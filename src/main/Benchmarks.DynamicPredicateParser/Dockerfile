# BenchmarkDotNet compiles a harness at run time, so keep the SDK and project sources.
ARG DOTNET_VERSION=10.0
FROM mcr.microsoft.com/dotnet/aspnet:${DOTNET_VERSION} AS target-runtime
FROM mcr.microsoft.com/dotnet/sdk:11.0
COPY --from=target-runtime /usr/share/dotnet/shared/ /usr/share/dotnet/shared/
ARG DOTNET_VERSION
ENV TargetFrameworks=net${DOTNET_VERSION}
WORKDIR /suite
COPY --chown=app:app global.json Directory.Build.props Directory.Packages.props ./
COPY --chown=app:app src/main/ src/main/
WORKDIR /suite/src/main/Benchmarks.DynamicPredicateParser
USER app
RUN dotnet build -c Release -f "$TargetFrameworks"
RUN ln -s "bin/Release/$TargetFrameworks/Benchmarks.DynamicPredicateParser" benchmark
ENTRYPOINT ["./benchmark"]
CMD ["--filter", "*"]
