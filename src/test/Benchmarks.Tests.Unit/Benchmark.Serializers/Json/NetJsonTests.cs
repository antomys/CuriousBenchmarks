using Benchmarks.Serializers.Json.Extensions;
using Benchmarks.Tests.Unit.Benchmark.Serializers.Models;
using FluentAssertions;

namespace Benchmarks.Tests.Unit.Benchmark.Serializers.Json;

/// <summary>
///     Unit tests of <see cref="NetJsonService" />.
/// </summary>
public class NetJsonTests
{
    /// <summary>
    ///     Unit testing of method <see cref="NetJsonService.Deserialize{T}" />.
    /// </summary>
    [Fact]
    public void NetJsonDeserialize_Returns_ValidModels()
    {
        // Arrange
        var expectedModels = TestsBase.GetTestModels();

        // Act
        var actualString = TestsBase.GetTestString();
        var actualModels = NetJSON.NetJSON.Deserialize<ICollection<TestModel>>(actualString, JsonServiceExtensions.NetJsonOptions);

        // Assert
        actualModels.Should().BeEquivalentTo(expectedModels);
    }

    /// <summary>
    ///     Unit testing of method <see cref="NetJsonService.Serialize{T}" />.
    /// </summary>
    [Fact]
    public void NetJsonSerialize_Returns_ValidStringModels()
    {
        // Arrange
        var expectedModels = TestsBase.GetTestModels();

        // Act
        var actualString = NetJSON.NetJSON.Serialize(expectedModels, JsonServiceExtensions.NetJsonOptions);

        // Assert
        TestsBase.AssertSerializedModels(actualString);
    }
}