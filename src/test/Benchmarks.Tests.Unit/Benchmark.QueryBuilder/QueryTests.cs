using System.Collections.Specialized;
using Benchmarks.QueryBuilder.Services.Query;
using Bogus;

namespace Benchmarks.Tests.Unit.Benchmark.QueryBuilder;

/// <summary>
///     Testing of query service (<see cref="QueryService" />).
/// </summary>
public sealed class QueryTests
{
    private const string DefaultUrl = "http://localhost";

    /// <summary>
    ///     Testing of method <see cref="QueryService.QueryDictionary" />.
    /// </summary>
    /// <param name="pairsCount">Count of query pairs.</param>
    [Theory, InlineData(0), InlineData(1), InlineData(5), InlineData(10)]
    public void QueryDictionary_Returns_RightQuery(int pairsCount)
    {
        // Arrange
        var dictionary = SetupDictionaryQuery(pairsCount);
        var expectedQuery = SetupExpectedUri(dictionary);

        // Act
        var actualQuery = new Uri(QueryService.QueryDictionary(DefaultUrl, dictionary));

        // Assert
        Assert.Equal(expectedQuery, actualQuery);
    }

    /// <summary>
    ///     Testing of method <see cref="QueryService.QueryNvcStringBuilder" />.
    /// </summary>
    /// <param name="pairsCount">Count of query pairs.</param>
    [Theory, InlineData(0), InlineData(1), InlineData(5), InlineData(10)]
    public void QueryNvcStringBuilder_Returns_RightQuery(int pairsCount)
    {
        // Arrange
        var dictionary = SetupNvcQuery(pairsCount);
        var expectedQuery = SetupExpectedUri(dictionary);

        // Act
        var actualQuery = new Uri(QueryService.QueryNvcStringBuilder(DefaultUrl, dictionary));

        // Assert
        Assert.Equal(expectedQuery, actualQuery);
    }

    /// <summary>
    ///     Testing of method <see cref="QueryService.QueryNvcStaticStringBuilder" />.
    /// </summary>
    /// <param name="pairsCount">Count of query pairs.</param>
    [Theory, InlineData(0), InlineData(1), InlineData(5), InlineData(10)]
    public void QueryNvcStaticStringBuilder_Returns_RightQuery(int pairsCount)
    {
        // Arrange
        var dictionary = SetupNvcQuery(pairsCount);
        var expectedQuery = SetupExpectedUri(dictionary);

        // Act
        var actualQuery = new Uri(QueryService.QueryNvcStaticStringBuilder(DefaultUrl, dictionary));

        // Assert
        Assert.Equal(expectedQuery, actualQuery);
    }

    [Fact]
    public void QueryNvcStaticStringBuilder_RecoversAfterRejectedKey()
    {
        var invalid = new NameValueCollection { { null, "invalid" } };
        var valid = new NameValueCollection { { "key", "value" } };

        Assert.Throws<ArgumentNullException>(() => QueryService.QueryNvcStaticStringBuilder(DefaultUrl, invalid));
        Assert.Equal($"{DefaultUrl}?key=value", QueryService.QueryNvcStaticStringBuilder(DefaultUrl, valid));
    }

    /// <summary>
    ///     Testing of method <see cref="QueryService.QueryAspNetCore" />.
    /// </summary>
    /// <param name="pairsCount">Count of query pairs.</param>
    [Theory, InlineData(0), InlineData(1), InlineData(5), InlineData(10)]
    public void QueryAspNetCore_Returns_RightQuery(int pairsCount)
    {
        // Arrange
        var dictionary = SetupQueryBuilderQuery(pairsCount);
        var expectedQuery = SetupExpectedUri(dictionary);

        // Act
        var actualQuery = new Uri(QueryService.QueryAspNetCore(DefaultUrl, dictionary));

        // Assert
        Assert.Equal(expectedQuery, actualQuery);
    }

    /// <summary>
    ///     Testing of method <see cref="QueryService.QueryAspNetCore" />.
    /// </summary>
    /// <param name="pairsCount">Count of query pairs.</param>
    [Theory, InlineData(0), InlineData(1), InlineData(5), InlineData(10)]
    public void QueryCustomBuilder_Returns_RightQuery(int pairsCount)
    {
        // Arrange
        var dictionary = SetupQueryCustomBuilderQuery(pairsCount);
        var expectedQuery = SetupExpectedUri(dictionary);

        // Act
        var actualQuery = new Uri(QueryService.QueryCustomBuilder(DefaultUrl, dictionary));

        // Assert
        Assert.Equal(expectedQuery, actualQuery);
    }

    /// <summary>
    ///     Testing of method <see cref="QueryService.QueryAspNetCore" />.
    /// </summary>
    /// <param name="pairsCount">Count of query pairs.</param>
    [Theory, InlineData(0), InlineData(1), InlineData(5), InlineData(10)]
    public void QueryValueStringBuilder_Returns_RightQuery(int pairsCount)
    {
        // Arrange
        var dictionary = SetupQueryValueStringBuilderQuery(pairsCount);
        var expectedQuery = SetupExpectedUri(dictionary);

        // Act
        var actualQuery = new Uri(QueryService.QueryValueStringBuilder(DefaultUrl, dictionary));

        // Assert
        Assert.Equal(expectedQuery, actualQuery);
    }

    /// <summary>
    ///     Testing of method <see cref="QueryService.LinqSelectJoin" />.
    /// </summary>
    /// <param name="pairsCount">Count of query pairs.</param>
    [Theory, InlineData(0), InlineData(1), InlineData(5), InlineData(10)]
    public void LinqSelectJoin_Returns_RightQuery(int pairsCount)
    {
        // Arrange
        var dictionary = SetupDictionaryQuery(pairsCount);
        var expectedQuery = SetupExpectedUri(dictionary);

        // Act
        var actualQuery = new Uri(QueryService.LinqSelectJoin(DefaultUrl, dictionary));

        // Assert
        Assert.Equal(expectedQuery, actualQuery);
    }

    /// <summary>
    ///     Testing of method <see cref="QueryService.QueryConcatString" />.
    /// </summary>
    /// <param name="pairsCount">Count of query pairs.</param>
    [Theory, InlineData(0), InlineData(1), InlineData(5), InlineData(10)]
    public void QueryConcatString_Returns_RightQuery(int pairsCount)
    {
        // Arrange
        var dictionary = SetupDictionaryQuery(pairsCount);
        var expectedQuery = SetupExpectedUri(dictionary);

        // Act
        var actualQuery = new Uri(QueryService.QueryConcatString(DefaultUrl, dictionary));

        // Assert
        Assert.Equal(expectedQuery, actualQuery);
    }

    /// <summary>
    ///     Testing of method <see cref="QueryService.QueryStringCreateConcat" />.
    /// </summary>
    /// <param name="pairsCount">Count of query pairs.</param>
    [Theory, InlineData(0), InlineData(1), InlineData(5), InlineData(10)]
    public void QueryStringCreateConcat_Returns_RightQuery(int pairsCount)
    {
        // Arrange
        var dictionary = SetupDictionaryQuery(pairsCount);
        var expectedQuery = SetupExpectedUri(dictionary);

        // Act
        var actualQuery = new Uri(QueryService.QueryStringCreateConcat(DefaultUrl, dictionary));

        // Assert
        Assert.Equal(expectedQuery, actualQuery);
    }

    /// <summary>
    ///     Testing of method <see cref="QueryService.QueryStringCreate" />.
    /// </summary>
    /// <param name="pairsCount">Count of query pairs.</param>
    [Theory, InlineData(0), InlineData(1), InlineData(5), InlineData(10)]
    public void QueryStringCreate_Returns_RightQuery(int pairsCount)
    {
        // Arrange
        var dictionary = SetupDictionaryQuery(pairsCount);
        var expectedQuery = SetupExpectedUri(dictionary);

        // Act
        var actualQuery = new Uri(QueryService.QueryStringCreate(DefaultUrl, dictionary));

        // Assert
        Assert.Equal(expectedQuery, actualQuery);
    }

    [Theory, InlineData(0), InlineData(1), InlineData(100)]
    public void SpanQueryVariants_EncodeEscapedCharactersAndKeepSeparators(int repetitions)
    {
        var key = new string(' ', repetitions);
        var value = string.Concat(Enumerable.Repeat("界😀\0", repetitions));
        var query = new QueryDictionary(2);
        query.TryAdd(key, value);
        if (repetitions > 0) query.TryAdd("&", "=");

        var expected = DefaultUrl + "?" + string.Concat(Enumerable.Repeat("%20", repetitions)) + "=" +
                       string.Concat(Enumerable.Repeat("%E7%95%8C%F0%9F%98%80%00", repetitions)) +
                       (repetitions > 0 ? "&%26=%3D" : "");

        AssertSpanQueryVariants(DefaultUrl, query, expected);
    }

    [Theory, InlineData(61), InlineData(62), InlineData(63)]
    public void SpanQueryVariants_WriteAcrossStackLimit(int keyLength)
    {
        const string url = "x";
        var key = new string('a', keyLength);
        var query = new QueryDictionary(1) { [key] = "" };

        // '=' is the final character, including when the query or URL plus query exactly fills the stack buffer.
        AssertSpanQueryVariants(url, query, $"{url}?{key}=");
    }

    [Fact]
    public void SpanQueryVariants_ReplaceLoneSurrogatesLikeUri()
    {
        const string key = "-._~%é\uD800";
        const string value = "\uDC00\uD83D\uDE00\uD800";
        var query = new QueryDictionary(1) { [key] = value };
        var expected = $"{DefaultUrl}?{Uri.EscapeDataString(key)}={Uri.EscapeDataString(value)}";

        AssertSpanQueryVariants(DefaultUrl, query, expected);
    }

    [Fact]
    public void QueryCustomBuilder_CountTracksPairsAddedByEitherOverload()
    {
        var builder = new QueryCustomBuilder();
        builder.Add("ignored", Array.Empty<string>());
        Assert.Equal(0, builder.Count);
        Assert.Equal("", builder.ToString());

        builder.Add("a", "");
        Assert.Equal(1, builder.Count);
        Assert.Equal("?a=", builder.ToString());

        builder.Add("", new[] { "", "two" });
        Assert.Equal(3, builder.Count);
        Assert.Equal("?a=&=&=two", builder.ToString());
    }

    private static void AssertSpanQueryVariants(string url, QueryDictionary query, string expected)
    {
        Assert.Equal(expected, QueryService.QueryStringCreate(url, query));
        Assert.Equal(expected, QueryService.QueryStringCreateStack(url, query));
        Assert.Equal(expected, QueryService.LinqQuerySpanVer2(url, query));
        Assert.Equal(expected, QueryService.QueryStringCreateConcat(url, query));
        var customBuilder = new QueryCustomBuilder(query);
        Assert.Equal(query.Count, customBuilder.Count);
        Assert.Equal(expected, QueryService.QueryCustomBuilder(url, customBuilder));
    }

    /// <summary>
    ///     Testing of method <see cref="QueryService.QueryStringCreateStack" />.
    /// </summary>
    /// <param name="pairsCount">Count of query pairs.</param>
    [Theory, InlineData(0), InlineData(1), InlineData(5), InlineData(10)]
    public void QueryStringCreateStack_Returns_RightQuery(int pairsCount)
    {
        // Arrange
        var dictionary = SetupQueryDictionaryQuery(pairsCount);
        var expectedQuery = SetupExpectedUri(dictionary);

        // Act
        var actualQuery = new Uri(QueryService.QueryStringCreateStack(DefaultUrl, dictionary));

        // Assert
        Assert.Equal(expectedQuery, actualQuery);
    }

    /// <summary>
    ///     Testing of method <see cref="QueryService.LinqQuerySpanVer2" />.
    /// </summary>
    /// <param name="pairsCount">Count of query pairs.</param>
    [Theory, InlineData(0), InlineData(1), InlineData(5), InlineData(10)]
    public void LinqQuerySpanVer2_Returns_RightQuery(int pairsCount)
    {
        // Arrange
        var dictionary = SetupQueryDictionaryQuery(pairsCount);
        var expectedQuery = SetupExpectedUri(dictionary);

        // Act
        var actualQuery = new Uri(QueryService.LinqQuerySpanVer2(DefaultUrl, dictionary));

        // Assert
        Assert.Equal(expectedQuery, actualQuery);
    }

    /// <summary>
    ///     Testing of method <see cref="QueryService.LinqQueryAggregate" />.
    /// </summary>
    /// <param name="pairsCount">Count of query pairs.</param>
    [Theory, InlineData(0), InlineData(1), InlineData(5), InlineData(10)]
    public void LinqQueryAggregate_Returns_RightQuery(int pairsCount)
    {
        // Arrange
        var dictionary = SetupQueryDictionaryQuery(pairsCount);
        var expectedQuery = SetupExpectedUri(dictionary);

        // Act
        var actualQuery = new Uri(QueryService.LinqQueryAggregate(DefaultUrl, dictionary));

        // Assert
        Assert.Equal(expectedQuery, actualQuery);
    }

    /// <summary>
    ///     Testing of method <see cref="QueryService.QueryFormUrlEncodedContent" />.
    /// </summary>
    /// <param name="pairsCount">Count of query pairs.</param>
    [Theory, InlineData(0), InlineData(1), InlineData(5), InlineData(10)]
    public void QueryFormUrlEncodedContent_Returns_RightQuery(int pairsCount)
    {
        // Arrange
        var dictionary = SetupQueryDictionaryQuery(pairsCount);
        var expectedQuery = SetupExpectedUri(dictionary);

        // Act
        var actualQuery = new Uri(QueryService.QueryFormUrlEncodedContent(DefaultUrl, dictionary));

        // Assert
        Assert.Equal(expectedQuery, actualQuery);
    }

    private static Dictionary<string, string> SetupDictionaryQuery(int size)
    {
        var dictionary = new Dictionary<string, string>(size);

        var faker = new Faker { Random = new Randomizer(420) };
        for (var i = 0; i < size; i++)
        {
            var (testKey, testValue) = (faker.Name.FirstName(), faker.Name.LastName());

            dictionary.TryAdd(testKey, testValue);
        }

        return dictionary;
    }

    private static QueryDictionary SetupQueryDictionaryQuery(int size)
    {
        var dictionary = new QueryDictionary(size);

        var faker = new Faker { Random = new Randomizer(420) };
        for (var i = 0; i < size; i++)
        {
            var (testKey, testValue) = (faker.Name.FirstName(), faker.Name.LastName());

            dictionary.TryAdd(testKey, testValue);
        }

        return dictionary;
    }

    private static NameValueCollection SetupNvcQuery(int size)
    {
        var nameValueCollection = new NameValueCollection(size);

        var faker = new Faker { Random = new Randomizer(420) };
        for (var i = 0; i < size; i++)
        {
            var (testKey, testValue) = (faker.Name.FirstName(), faker.Name.LastName());

            if (nameValueCollection.Get(testKey) is not null) continue;
            nameValueCollection.Add(testKey, testValue);
        }

        return nameValueCollection;
    }

    private static Microsoft.AspNetCore.Http.Extensions.QueryBuilder SetupQueryBuilderQuery(int size)
    {
        var dictionary = new Dictionary<string, string>(size);

        var faker = new Faker { Random = new Randomizer(420) };
        for (var i = 0; i < size; i++)
        {
            var (testKey, testValue) = (faker.Name.FirstName(), faker.Name.LastName());

            dictionary.TryAdd(testKey, testValue);
        }

        return new Microsoft.AspNetCore.Http.Extensions.QueryBuilder(dictionary);
    }

    private static QueryCustomBuilder SetupQueryCustomBuilderQuery(int size)
    {
        var dictionary = new Dictionary<string, string>(size);

        var faker = new Faker { Random = new Randomizer(420) };
        for (var i = 0; i < size; i++)
        {
            var (testKey, testValue) = (faker.Name.FirstName(), faker.Name.LastName());

            dictionary.TryAdd(testKey, testValue);
        }

        return new QueryCustomBuilder(dictionary);
    }

    private static QueryValueStringBuilder SetupQueryValueStringBuilderQuery(int size)
    {
        var dictionary = new Dictionary<string, string>(size);

        var faker = new Faker { Random = new Randomizer(420) };
        for (var i = 0; i < size; i++)
        {
            var (testKey, testValue) = (faker.Name.FirstName(), faker.Name.LastName());

            dictionary.TryAdd(testKey, testValue);
        }

        return new QueryValueStringBuilder(dictionary);
    }

    private static Uri SetupExpectedUri(Dictionary<string, string> dictionary)
    {
        if (dictionary.Count is 0) return new Uri(DefaultUrl);

        var resultString = string.Empty;
        var count = 0;

        foreach (var (testKey, testValue) in dictionary)
            resultString += count++ is 0
                ? $"{DefaultUrl}?{Uri.EscapeDataString(testKey)}={Uri.EscapeDataString(testValue)}"
                : $"&{Uri.EscapeDataString(testKey)}={Uri.EscapeDataString(testValue)}";

        return new Uri(resultString);
    }

    private static Uri SetupExpectedUri(QueryDictionary queryDictionary)
    {
        if (queryDictionary.Count is 0) return new Uri(DefaultUrl);

        var resultString = string.Empty;
        var count = 0;

        foreach (var (testKey, testValue) in queryDictionary)
            resultString += count++ is 0
                ? $"{DefaultUrl}?{Uri.EscapeDataString(testKey)}={Uri.EscapeDataString(testValue)}"
                : $"&{Uri.EscapeDataString(testKey)}={Uri.EscapeDataString(testValue)}";

        return new Uri(resultString);
    }

    private static Uri SetupExpectedUri(NameValueCollection nameValueCollection)
    {
        if (nameValueCollection.Count is 0) return new Uri(DefaultUrl);

        var resultString = string.Empty;
        var count = 0;

        foreach (var testKey in nameValueCollection.AllKeys)
            resultString += count++ is 0
                ? $"{DefaultUrl}?{Uri.EscapeDataString(testKey!)}={Uri.EscapeDataString(nameValueCollection[testKey]!)}"
                : $"&{Uri.EscapeDataString(testKey!)}={Uri.EscapeDataString(nameValueCollection[testKey]!)}";

        return new Uri(resultString);
    }

    private static Uri SetupExpectedUri(Microsoft.AspNetCore.Http.Extensions.QueryBuilder queryBuilder)
    {
        if (!queryBuilder.Any()) return new Uri(DefaultUrl);

        var resultString = string.Empty;
        var count = 0;

        foreach (var (testKey, testValue) in queryBuilder)
            resultString += count++ is 0
                ? $"{DefaultUrl}?{Uri.EscapeDataString(testKey)}={Uri.EscapeDataString(testValue)}"
                : $"&{Uri.EscapeDataString(testKey)}={Uri.EscapeDataString(testValue)}";

        return new Uri(resultString);
    }

    private static Uri SetupExpectedUri(QueryCustomBuilder queryBuilder)
    {
        if (!queryBuilder.Any()) return new Uri(DefaultUrl);

        var resultString = string.Empty;
        var count = 0;

        foreach (var (testKey, testValue) in queryBuilder)
            resultString += count++ is 0
                ? $"{DefaultUrl}?{Uri.EscapeDataString(testKey)}={Uri.EscapeDataString(testValue)}"
                : $"&{Uri.EscapeDataString(testKey)}={Uri.EscapeDataString(testValue)}";

        return new Uri(resultString);
    }

    private static Uri SetupExpectedUri(QueryValueStringBuilder queryBuilder)
    {
        if (!queryBuilder.Any()) return new Uri(DefaultUrl);

        var resultString = string.Empty;
        var count = 0;

        foreach (var (testKey, testValue) in queryBuilder)
            resultString += count++ is 0
                ? $"{DefaultUrl}?{Uri.EscapeDataString(testKey)}={Uri.EscapeDataString(testValue)}"
                : $"&{Uri.EscapeDataString(testKey)}={Uri.EscapeDataString(testValue)}";

        return new Uri(resultString);
    }
}