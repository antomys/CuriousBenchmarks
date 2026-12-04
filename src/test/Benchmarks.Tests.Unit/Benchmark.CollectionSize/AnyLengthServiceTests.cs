using System.Collections;
using Benchmarks.CollectionSize.Services;
using Benchmarks.Common;
using Bogus;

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

    [Theory, InlineData(0, false), InlineData(1, true), InlineData(5, true)]
    public void LazyEnumerableChecksAgree(int count, bool expected)
    {
        var values = new Faker().GetLazyEnumerable(_ => "value", count);

        Assert.False(values.TryGetNonEnumeratedCount(out _));
        Assert.Equal(expected, values.AnyEnumerable());
        Assert.Equal(expected, values.CountEnumerable());
        Assert.Equal(count, values.Count());
    }

    [Fact]
    public void ListBackedEnumerable_IsNotEnumerated()
    {
        // The fixture behind the IEnumerable<T> benchmarks: LINQ reads its Count property.
        Assert.True(new Faker().GetEnumerable(_ => "value", 5).TryGetNonEnumeratedCount(out var count));
        Assert.Equal(5, count);

        IEnumerable<string> values = new CountOnlyCollection(5);

        Assert.True(values.AnyEnumerable());
        Assert.True(values.CountEnumerable());
    }

    [Fact]
    public void IteratorSequence_IsWalkedByCountAndReadOnceByAny()
    {
        var reads = 0;

        Assert.True(Counting(1000).CountEnumerable());
        Assert.Equal(1000, reads);

        reads = 0;
        Assert.True(Counting(1000).AnyEnumerable());
        Assert.Equal(1, reads);

        IEnumerable<int> Counting(int count)
        {
            for (var i = 0; i < count; i++)
            {
                reads++;
                yield return i;
            }
        }
    }

    private sealed class CountOnlyCollection(int count) : ICollection<string>
    {
        public int Count => count;
        public bool IsReadOnly => true;
        public IEnumerator<string> GetEnumerator() => throw new InvalidOperationException("The collection was enumerated.");
        IEnumerator IEnumerable.GetEnumerator() => GetEnumerator();
        public void Add(string item) => throw new NotSupportedException();
        public void Clear() => throw new NotSupportedException();
        public bool Contains(string item) => throw new NotSupportedException();
        public void CopyTo(string[] array, int arrayIndex) => throw new NotSupportedException();
        public bool Remove(string item) => throw new NotSupportedException();
    }

    private static string[]? CreateValues(int? count) =>
        count is int length ? Enumerable.Repeat("value", length).ToArray() : null;
}
