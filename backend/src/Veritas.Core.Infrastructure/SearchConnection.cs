using Npgsql;

namespace Veritas.Core.Infrastructure.Data
{
    public static class SearchConnection
    {
        /// <summary>
        /// The defaults suit spinning disks and long reports: random_page_cost 4 avoids the full-text index, and
        /// parallel_setup_cost 1000 keeps the vector scan on one core. JIT compiling takes longer than these queries.
        /// </summary>
        private const string PlannerSettings = "-c random_page_cost=1.1 -c parallel_setup_cost=100 -c jit=off";

        public static string WithPlannerSettings(string connectionString)
        {
            var builder = new NpgsqlConnectionStringBuilder(connectionString);
            builder.Options = $"{PlannerSettings} {builder.Options}".TrimEnd();
            return builder.ConnectionString;
        }
    }
}
