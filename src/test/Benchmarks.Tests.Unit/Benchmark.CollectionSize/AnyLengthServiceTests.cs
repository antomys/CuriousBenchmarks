using Benchmarks.CollectionSize.Services;

namespace Benchmarks.Tests.Unit.CollectionSize;

public sealed class AnyLengthServiceTests
{
    [Theory, InlineData(null, false), InlineData(0, false), InlineData(1, true)]
    public void ArrayChecksAgree(int? count, bool expected)
    {
        var values = CreateValues(count);

        Assert.Equal(expected, values.AnyArray());
        Assert.Equal(expected, values.CountArray());
        Assert.Equal(expected, values.CountArrayPattern());
    }

    [Theory, InlineData(null, false), InlineData(0, false), InlineData(1, true)]
    public void ListChecksAgree(int? count, bool expected)
    {
        var values = CreateValues(count)?.ToList();

        Assert.Equal(expected, values.AnyList());
        Assert.Equal(expected, values.CountList());
        Assert.Equal(expected, values.CountListPattern());
    }

    [Theory, InlineData(null, false), InlineData(0, false), InlineData(1, true)]
    public void CollectionChecksAgree(int? count, bool expected)
    {
        ICollection<string>? values = CreateValues(count)?.ToList();

        Assert.Equal(expected, values.AnyCollection());
        Assert.Equal(expected, values.CountCollection());
        Assert.Equal(expected, values.CountCollectionPattern());
    }

    [Theory, InlineData(null, false), InlineData(0, false), InlineData(1, true)]
    public void EnumerableChecksAgree(int? count, bool expected)
    {
        // The benchmark has no CountPattern variant for IEnumerable<T>.
        IEnumerable<string>? values = CreateValues(count)?.ToList();

        Assert.Equal(expected, values.AnyEnumerable());
        Assert.Equal(expected, values.CountEnumerable());
    }

    private static string[]? CreateValues(int? count) =>
        count is int length ? Enumerable.Repeat("value", length).ToArray() : null;
}
