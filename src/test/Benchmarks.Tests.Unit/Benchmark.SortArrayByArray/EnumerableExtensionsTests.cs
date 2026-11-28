using FluentAssertions;
using Benchmarks.SortArrayByArray.Extensions;

namespace Benchmarks.Tests.Unit.SortArrayByArray;

/// <summary>
///     Tests for the shuffle helper used to prepare benchmark data.
///     The SortBenchmarks order variants return void and keep their data private, so their output cannot be
///     verified through the public surface.
/// </summary>
public sealed class EnumerableExtensionsTests
{
    [Fact]
    public void Randomize_ShouldKeep_All_Elements()
    {
        var source = Enumerable.Range(0, 200).ToArray();

        var result = source.Randomize();

        result.Should().BeEquivalentTo(source);
        result.Should().HaveCount(source.Length);
    }

    [Fact]
    public void Randomize_ShouldNotMutate_Source()
    {
        var source = Enumerable.Range(0, 50).ToArray();

        _ = source.Randomize();

        source.Should().Equal(Enumerable.Range(0, 50));
    }

    [Fact]
    public void Randomize_Empty_And_Single_ShouldWork()
    {
        Array.Empty<int>().Randomize().Should().BeEmpty();
        new[] { 42 }.Randomize().Should().Equal(42);
    }

    [Fact]
    public void Randomize_ShouldThrow_On_Null()
    {
        IEnumerable<int> source = null!;

        var act = () => source.Randomize();

        act.Should().Throw<ArgumentNullException>();
    }
}
