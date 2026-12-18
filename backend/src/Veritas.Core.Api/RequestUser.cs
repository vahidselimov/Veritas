using System;
using Microsoft.AspNetCore.Http;

namespace Veritas.Core.Api
{
    /// <summary>
    /// The signed-in user, as Next.js states it after checking the session. This API believes the header, so it must
    /// only be reachable by Next.js: whoever can call it directly can name any user.
    /// </summary>
    public static class RequestUser
    {
        public const string Header = "X-Veritas-User";

        /// <summary>No header is a guest (null). False when the value is not a user id.</summary>
        public static bool TryParse(string? header, out Guid? userId)
        {
            userId = null;
            if (header == null) return true;
            if (!Guid.TryParseExact(header, "D", out var id)) return false;
            userId = id;
            return true;
        }

        public static Guid? UserId(this HttpContext context) => context.Items[Header] as Guid?;

        /// <summary>Reads the header once for every request and refuses a malformed one.</summary>
        public static IApplicationBuilder UseRequestUser(this IApplicationBuilder app) =>
            app.Use(async (context, next) =>
            {
                string? header = context.Request.Headers.TryGetValue(Header, out var values) ? values.ToString() : null;
                if (!TryParse(header, out var userId))
                {
                    context.Response.StatusCode = StatusCodes.Status400BadRequest;
                    await context.Response.WriteAsJsonAsync(new { error = "The user id is not valid.", code = "INVALID_USER" });
                    return;
                }
                context.Items[Header] = userId;
                await next(context);
            });
    }
}
