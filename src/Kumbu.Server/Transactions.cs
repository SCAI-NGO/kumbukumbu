// SPDX-License-Identifier: AGPL-3.0-or-later
using MongoDB.Driver;

namespace Kumbu.Server;

public static class Transactions
{
    /// <summary>
    /// As <see cref="IClientSession.WithTransactionAsync{TResult}"/>, with the caller's token for the callback only: a
    /// caller who gives up gets an abort sent, never a transaction left open. The driver ends a transaction with that
    /// token too, and on a cancelled one sends neither its commit, which it then counts as done, nor its abort: the
    /// transaction stays open on the server with its locks until MongoDB's lifetime limit (60 s), and every write to its
    /// documents waits meanwhile. Checked once more after the callback, so that a caller who gave up gets no commit.
    /// </summary>
    public static Task<TResult> RunTransactionAsync<TResult>(
        this IClientSessionHandle session, Func<IClientSessionHandle, CancellationToken, Task<TResult>> callback,
        TransactionOptions? transactionOptions = null, CancellationToken cancellationToken = default) =>
        session.WithTransactionAsync(
            async (s, _) =>
            {
                var result = await callback(s, cancellationToken);
                cancellationToken.ThrowIfCancellationRequested();
                return result;
            },
            transactionOptions,
            CancellationToken.None);
}
