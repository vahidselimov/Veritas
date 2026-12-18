using System;
using System.Linq;
using Veritas.Core.Domain.Entities;

namespace Veritas.Core.Infrastructure
{
    /// <summary>
    /// Who sees a document: everyone when it has no owner, otherwise its owner alone. A null user is a guest.
    /// The Node.js engine has the same rule in src/lib/cloud-store.ts.
    /// </summary>
    public static class DocumentAccess
    {
        public static IQueryable<Document> VisibleTo(this IQueryable<Document> documents, Guid? userId) =>
            userId == null
                ? documents.Where(d => d.OwnerId == null)
                : documents.Where(d => d.OwnerId == null || d.OwnerId == userId);

        /// <summary>
        /// The same rule for passages "c" in a search. Needs the parameter @userId when there is a user.
        /// COALESCE changes nothing, because document_id is never null, but it keeps PostgreSQL off the index on it.
        /// Reading 50,000 passages document by document through that index took three times as long as a parallel scan.
        /// </summary>
        public static string SqlClause(Guid? userId) =>
            userId == null
                ? " AND COALESCE(c.document_id, c.id) IN (SELECT id FROM documents WHERE owner_id IS NULL)"
                : " AND COALESCE(c.document_id, c.id) IN (SELECT id FROM documents WHERE owner_id IS NULL OR owner_id = @userId)";
    }
}
