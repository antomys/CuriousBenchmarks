using Benchmarks.QueryBuilder.Services.Query;

namespace Benchmarks.Tests.Unit.Benchmark.QueryBuilder;

public sealed class QueryValueStringBuilderTests
{
    [Fact]
    public void Builder_UsesStableReferenceEquality()
    {
        var builder = new QueryValueStringBuilder { { "key", "value" } };
        var equivalent = new QueryValueStringBuilder { { "key", "value" } };
        var set = new HashSet<QueryValueStringBuilder> { builder };
        var dictionary = new Dictionary<QueryValueStringBuilder, string> { [builder] = "entry" };

        Assert.True(builder.Equals(builder));
        Assert.False(builder.Equals(equivalent));
        Assert.False(builder.Equals(builder.ToQueryString()));
        Assert.Contains(builder, set);
        Assert.True(dictionary.ContainsKey(builder));

        builder.Add("other", "value");

        Assert.Contains(builder, set);
        Assert.Equal("entry", dictionary[builder]);
    }
}
