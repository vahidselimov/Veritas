using System;
using System.Linq;
using System.Text.Json;
using Veritas.Core.Api;
using Veritas.Core.Domain.Entities;
using Veritas.Core.Infrastructure;
using Xunit;

namespace Veritas.Core.Tests
{
    /// <summary>The rule itself. scripts/verify-parity.ts checks it over HTTP and PostgreSQL in every route.</summary>
    public class DocumentAccessTests
    {
        private static readonly Guid Owner = Guid.NewGuid();
        private static readonly Document Shared = new() { Name = "shared" };
        private static readonly Document Private = new() { Name = "private", OwnerId = Owner };

        private static string[] SeenBy(Guid? userId) =>
            new[] { Shared, Private }.AsQueryable().VisibleTo(userId).Select(d => d.Name).ToArray();

        [Fact]
        public void VisibleToShowsSharedAndOwnDocumentsOnly()
        {
            Assert.Equal(new[] { "shared", "private" }, SeenBy(Owner));
            Assert.Equal(new[] { "shared" }, SeenBy(Guid.NewGuid()));
            Assert.Equal(new[] { "shared" }, SeenBy(null));
        }

        [Fact]
        public void SqlClauseAsksForTheOwnerOnlyWhenThereIsOne()
        {
            Assert.DoesNotContain("@userId", DocumentAccess.SqlClause(null));
            Assert.Contains("owner_id IS NULL OR owner_id = @userId", DocumentAccess.SqlClause(Owner));
        }

        [Fact]
        public void AbsentHeaderIsAGuestAndAMalformedOneIsRefused()
        {
            Assert.True(RequestUser.TryParse(null, out var guest));
            Assert.Null(guest);
            Assert.True(RequestUser.TryParse(Owner.ToString(), out var user));
            Assert.Equal(Owner, user);
            foreach (var bad in new[] { "", "me", $"{Owner},{Owner}", Owner.ToString("N") })
                Assert.False(RequestUser.TryParse(bad, out _), bad);
        }

        [Fact]
        public void TheOwnerIsNeverSerialized()
        {
            var json = JsonSerializer.Serialize(Private, new JsonSerializerOptions(JsonSerializerDefaults.Web));
            Assert.DoesNotContain(Owner.ToString(), json);
            Assert.DoesNotContain("owner", json, StringComparison.OrdinalIgnoreCase);
            Assert.Contains("\"isPrivate\":true", json);
        }
    }
}
