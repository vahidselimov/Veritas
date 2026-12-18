using Microsoft.EntityFrameworkCore;
using Veritas.Core.Api;
using Veritas.Core.Api.Services;
using Veritas.Core.Domain.Interfaces;
using Veritas.Core.Infrastructure.Data;
using Veritas.Core.Infrastructure.Services;

var builder = WebApplication.CreateBuilder(args);

// PostgreSQL connection string
var connectionString = builder.Configuration.GetConnectionString("DefaultConnection")
    ?? "Host=127.0.0.1;Port=5433;Database=veritas_corpus;Username=veritas;Password=veritas_secret";

builder.Services.AddDbContext<VeritasDbContext>(options =>
    options.UseNpgsql(SearchConnection.WithPlannerSettings(connectionString), o => o.UseVector()));

// Register memory cache, validation, spatial parser & Week 3 hybrid retrieval services
builder.Services.AddMemoryCache();
builder.Services.AddSingleton<IIngestionValidationService, IngestionValidationService>();
var embeddingSettings = EmbeddingSettings.Read(name => builder.Configuration[name]);
builder.Services.AddSingleton<IEmbeddingProvider>(_ =>
    embeddingSettings != null ? new RemoteEmbeddingService(embeddingSettings) : new DeterministicEmbeddingService());
builder.Services.AddSingleton<EmbeddingIndexer>();
builder.Services.AddSingleton<IEmbeddingIndexer>(services => services.GetRequiredService<EmbeddingIndexer>());
builder.Services.AddHostedService(services => services.GetRequiredService<EmbeddingIndexer>());
builder.Services.AddScoped<IPdfCoordinateExtractor, PdfSpatialParserService>();
builder.Services.AddScoped<IOcrService, OcrService>();
builder.Services.AddScoped<ICoordinateCacheService, CoordinateCacheService>();
builder.Services.AddScoped<IHybridSearchService, HybridSearchService>();

// CORS configuration for Next.js BFF
builder.Services.AddCors(options =>
{
    options.AddPolicy("AllowNextJs", policy =>
    {
        policy.WithOrigins("http://localhost:3000", "http://127.0.0.1:3000", "http://localhost:3001")
              .AllowAnyMethod()
              .AllowAnyHeader()
              .AllowCredentials();
    });
});

builder.Services.AddControllers();
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(c =>
{
    c.SwaggerDoc("v1", new Microsoft.OpenApi.Models.OpenApiInfo
    {
        Title = "VERITAS // CORPUS Core API (.NET 9)",
        Version = "v1",
        Description = "Enterprise C# .NET 9 High-Throughput Core API for Visual Grounded Deep Research"
    });
});

var app = builder.Build();

// The API description is for developers; production does not publish it
if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI(c =>
    {
        c.SwaggerEndpoint("/swagger/v1/swagger.json", "VERITAS Core API v1 (.NET 9)");
        c.RoutePrefix = "swagger";
    });
    app.MapGet("/", () => Results.Redirect("/swagger"));
}

app.UseCors("AllowNextJs");
app.UseAuthorization();
app.UseRequestUser();
app.MapControllers();

// Lexical search depends on the search_tsv trigger, so wait for a database that is still starting.
for (int attempt = 1; attempt <= 5; attempt++)
{
    try
    {
        await HybridIndexInitializer.EnsureInitializedAndBackfillAsync(app.Services);
        break;
    }
    catch (Exception ex)
    {
        app.Logger.LogWarning(ex, "PostgreSQL hybrid search initialization failed (attempt {Attempt}/5).", attempt);
        if (attempt < 5) await Task.Delay(TimeSpan.FromSeconds(3));
    }
}

// Without its database this engine can do nothing, so it must not report itself healthy.
app.MapGet("/health", async (VeritasDbContext db, IEmbeddingProvider embeddings, IEmbeddingIndexer indexer, CancellationToken ct) =>
{
    bool connected = await db.Database.CanConnectAsync(ct);
    return Results.Json(new
    {
        status = connected ? "healthy" : "unhealthy",
        framework = "ASP.NET Core 9.0 (.NET 9)",
        database = connected ? "PostgreSQL 16 + pgvector" : "unreachable",
        engine = "Veritas.Core.Api",
        embeddingModel = embeddings.ProviderName,
        pendingEmbeddings = indexer.Pending,
        timestamp = DateTime.UtcNow
    }, statusCode: connected ? StatusCodes.Status200OK : StatusCodes.Status503ServiceUnavailable);
});

app.Run();
