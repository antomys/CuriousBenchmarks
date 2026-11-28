using FluentAssertions;
using Benchmarks.Flattening;

namespace Benchmarks.Tests.Unit.Flattening;

/// <summary>
///     Checks that the reflection and the direct flattening of <see cref="FlatBenchmarks" /> are comparable.
///     Both methods are public benchmark methods operating on the same seeded model.
/// </summary>
public sealed class FlatBenchmarksTests
{
    private static FlatBenchmarks Create()
    {
        var benchmarks = new FlatBenchmarks();
        benchmarks.SetupWithSeed(20240426);
        return benchmarks;
    }

    [Fact]
    public void Reflection_And_Direct_ShouldProduce_Same_Number_Of_Entries_And_Values()
    {
        var benchmarks = Create();

        var reflection = benchmarks.ToFlatReflection();
        var direct = benchmarks.ToFlatDirectModel()!;

        reflection.Should().HaveCount(direct.Count);
        reflection.Values.OrderBy(v => v, StringComparer.Ordinal).Should().Equal(direct.Values.OrderBy(v => v, StringComparer.Ordinal));
    }

    [Fact]
    public void Reflection_And_Direct_ShouldProduce_Same_Keys()
    {
        var benchmarks = Create();

        var reflection = benchmarks.ToFlatReflection();
        reflection.Keys.Should().BeEquivalentTo(new[]
        {
            "email", "isEmailTrusted", "isPhoneTrusted", "phone", "address", "city", "country"
        });
        reflection.Should().BeEquivalentTo(benchmarks.ToFlatDirectModel());
    }
}
