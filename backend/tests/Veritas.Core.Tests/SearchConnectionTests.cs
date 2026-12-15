using Npgsql;
using Veritas.Core.Infrastructure.Data;
using Xunit;

namespace Veritas.Core.Tests
{
    public class SearchConnectionTests
    {
        [Fact]
        public void AddsPlannerSettingsAndKeepsTheRest()
        {
            var tuned = new NpgsqlConnectionStringBuilder(
                SearchConnection.WithPlannerSettings("Host=db;Port=5432;Database=veritas;Username=u;Password=p"));

            Assert.Equal("db", tuned.Host);
            Assert.Equal("p", tuned.Password);
            Assert.Contains("-c random_page_cost=1.1", tuned.Options);
            Assert.Contains("-c parallel_setup_cost=100", tuned.Options);
            Assert.Contains("-c jit=off", tuned.Options);
        }

        [Fact]
        public void LetsTheOperatorOverrideThem()
        {
            var tuned = new NpgsqlConnectionStringBuilder(
                SearchConnection.WithPlannerSettings("Host=db;Options=-c jit=on"));

            // PostgreSQL applies options from left to right, so the operator's value must come last.
            Assert.EndsWith("-c jit=on", tuned.Options);
        }
    }
}
