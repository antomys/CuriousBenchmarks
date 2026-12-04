using Benchmarks.String.Services;
using Bogus;

namespace Benchmarks.Tests.Unit.Benchmark.String;

/// <summary>
///     Tests of <see cref="ArrayPoolStringService" />
/// </summary>
public sealed class ArrayPoolStringTests
{
    private readonly Faker _faker = new() { Random = new Randomizer(420) };

    /// <summary>
    ///     Test of 'ArrayPoolStringService.ToDashFormat' method.
    /// </summary>
    [Fact]
    public void ToDashFormat_Returns_RightDashedView()
    {
        // Arrange
        var firstValue = $"{_faker.Random.String2(10)} {_faker.Random.String2(5)}";
        var secondValue = _faker.Random.String2(10);
        var thirdValue = _faker.Random.String2(10);

        var expectedString = $"{firstValue} - {secondValue}";
        var expectedCollectionString = $"{firstValue} - {secondValue} - {thirdValue}";

        // Act
        var actualString = ArrayPoolStringService.ToDashFormat(firstValue, secondValue);
        var actualCollectionString = ArrayPoolStringService.ToDashFormat(new[] {firstValue, secondValue, thirdValue});

        // Arrange
        Assert.Equal(expectedString, actualString);
        Assert.Equal(expectedCollectionString, actualCollectionString);
    }

    /// <summary>
    ///     Test of 'ArrayPoolStringService.ToLinkFormat' method.
    /// </summary>
    [Fact]
    public void ToLinkFormat_Returns_RightLink()
    {
        // Arrange
        var firstValue1 = _faker.Random.String2(10);
        var firstValue2 = _faker.Random.String2(10);
        var secondValue = _faker.Random.String2(10);
        var thirdValue = _faker.Random.String2(10);

        var additionalString = _faker.Random.String2(60);
        var firstValue = $"{firstValue1} {firstValue2}";

        var expectedOneValue = $"{firstValue1}-{firstValue2}";
        var expectedStackString = $"{firstValue1}-{firstValue2}-{secondValue}";
        var expectedCollectionString = $"{firstValue1}-{firstValue2}-{secondValue}-{thirdValue}";

        var expectedArrayPoolString = $"{firstValue1}-{additionalString}";
        additionalString = $"{additionalString}          ";

        // Act
        var actualOneValue = ArrayPoolStringService.ToLinkFormat(firstValue);
        var actualStackString = ArrayPoolStringService.ToLinkFormat(firstValue, secondValue);
        var actualArrayPoolString = ArrayPoolStringService.ToLinkFormat(firstValue1, additionalString);
        var actualThreeStrings = ArrayPoolStringService.ToLinkFormat(firstValue, secondValue, thirdValue);
        var actualCollectionString = ArrayPoolStringService.ToLinkFormat([firstValue, secondValue, thirdValue]);

        // Arrange
        Assert.Equal(expectedOneValue, actualOneValue);
        Assert.Equal(expectedStackString, actualStackString);
        Assert.Equal(expectedArrayPoolString, actualArrayPoolString);
        Assert.Equal(expectedCollectionString, actualCollectionString);
        Assert.Equal(expectedCollectionString, actualThreeStrings);
    }

    /// <summary>
    ///     Test of 'ArrayPoolStringService.Contains' method when returns 'true' boolean.
    /// </summary>
    [Fact]
    public void Contains_Returns_RightBool()
    {
        // Arrange
        const char existingChar = ' ';
        const char nonExistingChar = '/';

        var inputString = $"{_faker.Random.String2(10)}{existingChar}{_faker.Random.String2(5)}";

        // Act
        var actualExistingResult = ArrayPoolStringService.Contains(inputString, c => c is existingChar);
        var actualNonExistingResult = ArrayPoolStringService.Contains(inputString, c => c is nonExistingChar);

        // Arrange
        Assert.True(actualExistingResult);
        Assert.False(actualNonExistingResult);
    }

    /// <summary>
    ///     Test of 'ArrayPoolStringService.Contains' method when returns 'false' boolean
    /// </summary>
    [Fact]
    public void Contains_ReturnsFalse_WhenEmpty()
    {
        // Arrange
        const char randomChar = ' ';

        var inputString = string.Empty;

        // Act
        var actualStringEmptyResult = ArrayPoolStringService.Contains(inputString, c => c is randomChar);

        // Arrange
        Assert.False(actualStringEmptyResult);
    }

    /// <summary>
    ///     Test of 'ArrayPoolStringService.Contains' method when throws <see cref="ArgumentNullException" />.
    /// </summary>
    [Fact]
    public void Contains_ThrownArgumentNullException_WhenNullString()
    {
        // Arrange
        const char randomChar = ' ';

        // Act + Assert
        Assert.Throws<ArgumentNullException>(() => ArrayPoolStringService.Contains(null, c => c is randomChar));
    }

    /// <summary>
    ///     A single input has no following part, so the slug must not end with the delimiter.
    /// </summary>
    [Theory]
    [InlineData("abc def  ", "abc-def")]
    [InlineData("Abc  ", "abc")]
    [InlineData("abc", "abc")]
    public void ToLinkFormat_SingleInput_HasNoTrailingDelimiter(string input, string expected)
    {
        Assert.Equal(expected, ArrayPoolStringService.ToLinkFormat(input));
    }

    /// <summary>
    ///     The single-input result must not depend on the capacity of the stack or rented buffer.
    /// </summary>
    [Theory, InlineData(10), InlineData(63), InlineData(64), InlineData(65), InlineData(70), InlineData(100), InlineData(128), InlineData(129)]
    public void ToLinkFormat_SingleInput_KeepsItsLength(int length)
    {
        var input = new string('a', length);

        Assert.Equal(input, ArrayPoolStringService.ToLinkFormat(input));
    }
}