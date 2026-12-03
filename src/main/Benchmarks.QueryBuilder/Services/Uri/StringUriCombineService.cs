namespace Benchmarks.QueryBuilder.Services.Uri;

/// <summary>
///     Service for combining Uri with relative paths using theirs string interpretations.
/// </summary>
public static class StringUriCombineService
{
    private const char UriDelimiter = '/';

    /// <summary>
    ///     Creates concatenated uri by using span and 'string.Create' method.
    /// </summary>
    /// <param name="absoluteUri">Base <see cref="Uri" />.</param>
    /// <param name="relativePath">Additional relative path.</param>
    /// <returns>Constructed and concatenated new <see cref="Uri" />.</returns>
    public static System.Uri UriSpan(string absoluteUri, string relativePath)
    {
        if (string.IsNullOrEmpty(absoluteUri) || string.IsNullOrEmpty(relativePath))
            throw new UriFormatException();

        var addDelimiter = !absoluteUri.EndsWith(UriDelimiter);
        var pathOffset = relativePath.StartsWith(UriDelimiter) ? 1 : 0;
        if (pathOffset == 1 && relativePath.Length > 1 && relativePath[1] == UriDelimiter)
            throw new UriFormatException(nameof(relativePath));

        var length = absoluteUri.Length + relativePath.Length - pathOffset + (addDelimiter ? 1 : 0);
        var resultString = string.Create(length, (absoluteUri, relativePath, addDelimiter, pathOffset), static (span, state) =>
        {
            var (uri, path, addSlash, offset) = state;
            uri.CopyTo(span);
            var index = uri.Length;
            if (addSlash) span[index++] = UriDelimiter;
            path.AsSpan(offset).CopyTo(span[index..]);
        });

        return new System.Uri(resultString);
    }

    /// <summary>
    ///     Creates concatenated uri by interpolation of two relative strings.
    /// </summary>
    /// <param name="absoluteUri">Base <see cref="Uri" />.</param>
    /// <param name="relativePath">Additional relative path.</param>
    /// <returns>Constructed and concatenated new <see cref="Uri" />.</returns>
    public static System.Uri UriCombine(string absoluteUri, string relativePath)
    {
        absoluteUri = absoluteUri.TrimEnd(UriDelimiter);
        relativePath = relativePath.TrimStart(UriDelimiter);

        return new System.Uri($"{absoluteUri}/{relativePath}");
    }

    /// <summary>
    ///     Creates concatenated uri by switch case and regex.
    /// </summary>
    /// <param name="path">Base <see cref="Uri" />.</param>
    /// <param name="relative">Additional relative path.</param>
    /// <returns>Constructed and concatenated new <see cref="Uri" />.</returns>
    public static System.Uri UriSwitch(string path, string relative)
    {
        switch (relative.Length)
        {
            case 0 when path.Length is 0:
                throw new UriFormatException();
            case 0:
                return new System.Uri(path);
        }

        if (path.Length is 0) throw new UriFormatException();

        path = path.Replace('\\', UriDelimiter);
        relative = relative.Replace('\\', UriDelimiter);

        return new System.Uri($"{path.TrimEnd(UriDelimiter)}{UriDelimiter}{relative.TrimStart(UriDelimiter)}");
    }

    /// <summary>
    ///     Creates concatenated uri by using <see cref="UriBuilder" />.
    /// </summary>
    /// <param name="absoluteUri">Base <see cref="Uri" />.</param>
    /// <param name="relativePath">Additional relative path.</param>
    /// <returns>Constructed and concatenated new <see cref="Uri" />.</returns>
    public static System.Uri UriBuilderTryCreate(string absoluteUri, string relativePath)
    {
        var baseUri = new UriBuilder(absoluteUri);

        if (!System.Uri.TryCreate(baseUri.Uri, relativePath, out var newUri)) throw new UriFormatException("Unable to combine specified url values");

        return newUri;
    }

    /// <summary>
    ///     Creates concatenated uri by using combination with caching.
    /// </summary>
    /// <param name="absoluteUri">Base <see cref="Uri" />.</param>
    /// <param name="relativePath">Additional relative path.</param>
    /// <returns>Constructed and concatenated new <see cref="Uri" />.</returns>
    public static System.Uri UriCombineCached(string absoluteUri, string relativePath)
    {
        // Avoid the use of Uri as it's not needed, and adds a bit of overhead.
        if (string.IsNullOrEmpty(absoluteUri)) throw new ArgumentNullException(absoluteUri);

        var baseUri = absoluteUri.EndsWith(UriDelimiter) ? absoluteUri : absoluteUri + UriDelimiter;

        if (relativePath.StartsWith("//", StringComparison.Ordinal))
            throw new UriFormatException(nameof(relativePath));

        var relative = relativePath.StartsWith(UriDelimiter) ? relativePath[1..] : relativePath;

        return new System.Uri(baseUri + relative);
    }

    /// <summary>
    ///     Creates concatenated uri by using interpolation.
    /// </summary>
    /// <param name="absoluteUri">Base <see cref="Uri" />.</param>
    /// <param name="relativePath">Additional relative path.</param>
    /// <returns>Constructed and concatenated new <see cref="Uri" />.</returns>
    public static System.Uri UriAppend(string absoluteUri, string relativePath)
    {
        if (string.IsNullOrEmpty(absoluteUri)) throw new ArgumentNullException(nameof(absoluteUri));

        if (relativePath.StartsWith("//", StringComparison.Ordinal))
            throw new UriFormatException(nameof(relativePath));

        var delimiter = absoluteUri.EndsWith(UriDelimiter) ? string.Empty : "/";
        var pathOffset = relativePath.StartsWith(UriDelimiter) ? 1 : 0;
        return new System.Uri($"{absoluteUri}{delimiter}{relativePath.AsSpan(pathOffset)}");
    }
}