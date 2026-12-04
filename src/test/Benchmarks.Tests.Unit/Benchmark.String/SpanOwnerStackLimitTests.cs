using Benchmarks.String.Services;

namespace Benchmarks.Tests.Unit.Benchmark.String;

/// <summary>
///     Inputs above the stack limit must use the pooled buffer in every <see cref="SpanOwnerStringService" /> overload.
/// </summary>
public sealed class SpanOwnerStackLimitTests
{
    private const int StackSize = 512 * 1024;

    // Two bytes per char: four times the stack of the worker thread.
    private const int LongLength = StackSize;

    /// <summary>
    ///     A stack buffer sized by the input would overflow this thread and end the test process.
    /// </summary>
    /// <param name="inputCount">Number of inputs passed to the overload.</param>
    [Theory, InlineData(1), InlineData(2), InlineData(3)]
    public void ToLinkFormat_LongInput_DoesNotUseTheStack(int inputCount)
    {
        var longInput = new string('a', LongLength);
        string? actual = null;

        var thread = new Thread(() => actual = inputCount switch
        {
            1 => SpanOwnerStringService.ToLinkFormat(longInput),
            2 => SpanOwnerStringService.ToLinkFormat(longInput, "b"),
            _ => SpanOwnerStringService.ToLinkFormat(longInput, "b", "c")
        }, StackSize);
        thread.Start();
        thread.Join();

        var expected = inputCount switch { 1 => longInput, 2 => longInput + "-b", _ => longInput + "-b-c" };
        Assert.Equal(expected, actual);
    }
}
