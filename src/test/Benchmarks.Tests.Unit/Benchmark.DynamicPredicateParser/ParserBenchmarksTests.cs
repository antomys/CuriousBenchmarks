using FluentAssertions;
using Benchmarks.DynamicPredicateParser;

namespace Benchmarks.Tests.Unit.DynamicPredicateParser;

/// <summary>
///     Both parsers in <see cref="ParserBenchmarks" /> must find the same single matching model.
/// </summary>
public sealed class ParserBenchmarksTests
{
    [Theory, InlineData(1), InlineData(10), InlineData(100)]
    public void Parsers_ShouldReturn_Same_Matching_Model(int size)
    {
        var benchmarks = new ParserBenchmarks { GenerationSize = size };
        benchmarks.SetupWithSeed(20240426);

        var dynamicCore = benchmarks.DynamicCore();
        var predicateParser = benchmarks.PredicateParser();

        dynamicCore.Should().NotBeNull();
        dynamicCore!.Id.Should().Be("id");
        dynamicCore.Number.Should().Be(123);
        predicateParser.Should().BeSameAs(dynamicCore);
    }
}
