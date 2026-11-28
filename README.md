<!-- Improved compatibility of back to top link: See: https://github.com/othneildrew/Best-README-Template/pull/73 -->
<a id="readme-top"></a>


<!-- PROJECT SHIELDS -->
<!--
*** I'm using markdown "reference style" links for readability.
*** Reference links are enclosed in brackets [ ] instead of parentheses ( ).
*** See the bottom of this document for the declaration of the reference variables
*** for contributors-url, forks-url, etc. This is an optional, concise syntax you may use.
*** https://www.markdownguide.org/basic-syntax/#reference-style-links
-->
[![Contributors][contributors-shield]][contributors-url]
[![Forks][forks-shield]][forks-url]
[![Stargazers][stars-shield]][stars-url]
[![Issues][issues-shield]][issues-url]
[![MIT License][license-shield]][license-url]
[![LinkedIn][linkedin-shield]][linkedin-url]

![GitHub last commit](https://img.shields.io/github/last-commit/antomys/CuriousBenchmarks.svg)
[![CI](https://github.com/antomys/CuriousBenchmarks/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/antomys/CuriousBenchmarks/actions/workflows/ci.yml)
[![Benchmarks](https://github.com/antomys/CuriousBenchmarks/actions/workflows/benchmarks.yml/badge.svg?branch=master)](https://github.com/antomys/CuriousBenchmarks/actions/workflows/benchmarks.yml)
[![Results](https://img.shields.io/badge/results-GitHub%20Pages-4b2bb8)](https://antomys.github.io/CuriousBenchmarks/)
[![codecov](https://codecov.io/gh/antomys/CuriousBenchmarks/branch/master/graph/badge.svg?token=8L4HN9FAIV)](https://app.codecov.io/gh/antomys/CuriousBenchmarks)

<!-- PROJECT LOGO -->
<br />
<div align="center">
  <a href="https://github.com/antomys/CuriousBenchmarks">
    <img src="assets/icon.png" alt="Logo" width="175" height="175">
  </a>

<h3 align="center">Curious Benchmarks</h3>

  <p align="center">
    A repository housing targeted investigations and performance analyses of various .NET development approaches, offering developers insights into optimization techniques and architectural decisions.
    <br />
    <a href="https://antomys.github.io/CuriousBenchmarks/"><strong>Explore the benchmark results »</strong></a>
    <br />
    <br />
    <a href="https://antomys.github.io/CuriousBenchmarks/">Results dashboard</a>
    ·
    <a href="https://github.com/antomys/CuriousBenchmarks/issues/new?labels=bug&template=bug-report---.md">Report Bug</a>
    ·
    <a href="https://github.com/antomys/CuriousBenchmarks/issues/new?labels=enhancement&template=feature-request---.md">Request Feature</a>
  </p>
</div>


<!-- TABLE OF CONTENTS -->
<details>
  <summary>Table of Contents</summary>
  <ol>
    <li>
      <a href="#about-the-project">About The Project</a>
      <ul>
        <li><a href="#built-with">Built With</a></li>
      </ul>
    </li>
    <li>
      <a href="#getting-started">Getting Started</a>
      <ul>
        <li><a href="#prerequisites">Prerequisites</a></li>
        <li><a href="#installation">Installation</a></li>
      </ul>
    </li>
    <li><a href="#results">Results</a></li>
    <li><a href="#ci--results">CI &amp; results</a></li>
    <li><a href="#usage">Usage</a></li>
    <li><a href="#roadmap">Roadmap</a></li>
    <li><a href="#contributing">Contributing</a></li>
    <li><a href="#license">License</a></li>
    <li><a href="#contact">Contact</a></li>
    <li><a href="#acknowledgments">Acknowledgments</a></li>
  </ol>
</details>

<details>
   <summary>Benchmarks Table of Contents</summary>
   <ol>
      <li>
         <a href="https://github.com/antomys/CuriousBenchmarks/blob/master/src/main/Benchmarks.Enum/Readme.md">Enum boxing-unboxing benchmarks</a>
         <ul>
            <li>
               <a href="https://github.com/antomys/CuriousBenchmarks/blob/master/src/main/Benchmarks.Enum/Readme.md#benchmarks">Benchmarks</a>
               <ul>
                  <li>
                     <a href="https://github.com/antomys/CuriousBenchmarks/blob/master/src/main/Benchmarks.Enum/Readme.md#benchmarks">Getting value as string from Enum</a>
                  </li>
                  <li>
                     <a href="https://github.com/antomys/CuriousBenchmarks/blob/master/src/main/Benchmarks.Enum/Readme.md#benchmarks">Getting name of Enum</a>
                  </li>
               </ul>
            </li>
         </ul>
      </li>
      <li>
         <a href="https://github.com/antomys/CuriousBenchmarks/blob/master/src/main/Benchmarks.CollectionSize/Readme.md">Comparison Length check methods of collections</a>
         <ul>
            <li>
               <a href="https://github.com/antomys/CuriousBenchmarks/blob/master/src/main/Benchmarks.CollectionSize/Readme.md#benchmarks">Benchmarks</a>
               <ul>
                  <li>
                     <a href="https://github.com/antomys/CuriousBenchmarks/blob/master/src/main/Benchmarks.CollectionSize/Readme.md#getting-size-by-count">Getting Size by '.Count'</a>
                  </li>
                  <li>
                     <a href="https://github.com/antomys/CuriousBenchmarks/blob/master/src/main/Benchmarks.CollectionSize/Readme.md#getting-size-by-any-method">Getting Size by '.Any()' method</a>
                  </li>
               </ul>
            </li>
         </ul>
      </li>
      <li>
         <a href="https://github.com/antomys/CuriousBenchmarks/blob/master/src/main/Benchmarks.GroupByVsDistinct/Readme.md">Comparing GroupBy/Distinct/DistinctBy for getting unique items</a>
         <ul>
            <li>
               <a href="https://github.com/antomys/CuriousBenchmarks/blob/master/src/main/Benchmarks.GroupByVsDistinct/Readme.md#benchmarks">Benchmarks</a>
            </li>
         </ul>
      </li>
      <li>
         <a href="https://github.com/antomys/CuriousBenchmarks/blob/master/src/main/Benchmarks.Iterators/Readme.md">Comparing different iterators (for,foreach, linq, ref foreach, etc.)</a>
      </li>
      <li>
         <a href="https://github.com/antomys/CuriousBenchmarks/blob/master/src/main/Benchmarks.String/Readme.md">Comparing different string link formatting, dashing for dash view, concatenating and generating unique string</a>
      </li>
      <li>
         <a href="https://github.com/antomys/CuriousBenchmarks/blob/master/src/main/Benchmarks.Serializers.Json/Readme.md">Json Serialization/Deserialization</a>
         <ul>
            <li>
               <a href="https://github.com/antomys/CuriousBenchmarks/blob/master/src/main/Benchmarks.Serializers.Json/Readme.md#benchmarks">Benchmarks</a>
               <ul>
                  <li>
                     <a href="https://github.com/antomys/CuriousBenchmarks/blob/master/src/main/Benchmarks.Serializers.Json/Readme.md#json-serialization">Serialization</a>
                  </li>
                  <li>
                     <a href="https://github.com/antomys/CuriousBenchmarks/blob/master/src/main/Benchmarks.Serializers.Json/Readme.md#json-deserialization">Deserialization</a>
                  </li>
               </ul>
            </li>
         </ul>
      </li>
      <li>
         <a href="https://github.com/antomys/CuriousBenchmarks/blob/master/src/main/Benchmarks.Serializers.Binary/Readme.md">Binary Serialization/Deserialization</a>
         <ul>
            <li>
               <a href="https://github.com/antomys/CuriousBenchmarks/blob/master/src/main/Benchmarks.Serializers.Binary/Readme.md#benchmarks">Benchmarks</a>
               <ul>
                  <li>
                     <a href="https://github.com/antomys/CuriousBenchmarks/blob/master/src/main/Benchmarks.Serializers.Binary/Readme.md#binary-serialization">Serialization</a>
                  </li>
                  <li>
                     <a href="https://github.com/antomys/CuriousBenchmarks/blob/master/src/main/Benchmarks.Serializers.Binary/Readme.md#binary-deserialization">Deserialization</a>
                  </li>
               </ul>
            </li>
         </ul>
      </li>
      <li>
         <a href="https://github.com/antomys/CuriousBenchmarks/blob/master/src/main/Benchmarks.SortArrayByArray/readme.md">Sort array of T by ids from string array</a>
      </li>
      <li>
         <a href="https://github.com/antomys/CuriousBenchmarks/blob/master/src/main/Benchmarks.String/Readme.md">[WIP] String Manipulations</a>
      </li>
      <li>
         <a href="https://github.com/antomys/CuriousBenchmarks/blob/master/src/main/Benchmarks.Flattening/README.MD">Model flattening</a>
      </li>
      <li>
         <a href="https://github.com/antomys/CuriousBenchmarks/blob/master/src/main/Benchmarks.Stopwatch/README.MD">A new stopwatch approach</a>
      </li>
      <li>
         <a href="https://github.com/antomys/CuriousBenchmarks/blob/master/src/main/Benchmarks.QueryBuilder/readme.md">URL Concat and Query building</a>
         <ul>
            <li>
               <a href="https://github.com/antomys/CuriousBenchmarks/blob/master/src/main/Benchmarks.QueryBuilder/readme.md#url-concatenation">URL Concatenation</a>
            </li>
            <li>
               <a href="https://github.com/antomys/CuriousBenchmarks/blob/master/src/main/Benchmarks.QueryBuilder/readme.md#query-building-approaches">Query Building</a>
            </li>
         </ul>
      </li>
   </ol>
</details>

<!-- ABOUT THE PROJECT -->
## About The Project

A curated collection of in-depth studies exploring various .NET development approaches, focusing on performance optimization and best practices. This repository houses detailed investigations into different techniques, architectural patterns, and implementation strategies within the .NET ecosystem. Each analysis aims to provide developers with valuable insights to enhance application efficiency and make informed decisions when designing .NET solutions.
<p align="right">(<a href="#readme-top">back to top</a>)</p>



### Built With

[![.NET][.NET]][.NET]

<p align="right">(<a href="#readme-top">back to top</a>)</p>

<!-- RESULTS -->
## Results

Up-to-date results for every benchmark live on the dashboard: **[antomys.github.io/CuriousBenchmarks](https://antomys.github.io/CuriousBenchmarks/)**.
It shows the latest run, what got slower or faster since the previous run, .NET 10 vs .NET 11, Ubuntu vs Windows vs macOS,
and the history of any single benchmark. Lower is better everywhere; numbers come from shared GitHub-hosted runners, so treat
small changes as noise and check the trend before drawing conclusions.

## CI & results

| Workflow | Trigger | What it does |
|---|---|---|
| [`ci.yml`](.github/workflows/ci.yml) | push / PR to `master` | Builds and runs the unit tests on `ubuntu`, `macos`, `windows` × `net10.0`, `net11.0`; uploads TRX results; Codecov from ubuntu/net11.0. |
| [`benchmarks.yml`](.github/workflows/benchmarks.yml) | push to `master`, weekly (Mon 03:17 UTC), manual | Runs every `src/main/Benchmarks.*` executable with BenchmarkDotNet on the same 3 × 2 matrix, ingests the JSON reports into [`docs/data`](docs/data), commits them to `master` (`[skip ci]`) and redeploys GitHub Pages. Manual runs can pick the job (`dry`/`short`/`medium`), suites, OS and TFM. |
| [`pages.yml`](.github/workflows/pages.yml) | changes to `site/`, `docs/data/`, `scripts/` | Validates and redeploys the dashboard (PRs: validation only). |

Data flow: each benchmark leg uploads BenchmarkDotNet's `*-report-full-compressed.json` plus a small environment manifest as an
artifact (raw output kept 30 days) → [`scripts/ingest.mjs`](scripts/ingest.mjs) normalizes it into one compact file per run
under `docs/data/runs/`, compares every case with the previous run (flagged only beyond max(5 %, 2 × error)) and rebuilds
`index.json`, `latest.json` and `trends/` → the static site in [`site/`](site) renders it. See [`docs/data/README.md`](docs/data/README.md).

Preview the dashboard locally from the repository root with `python -m http.server` (or any static server) and open
`http://localhost:8000/site/`; validate with `node scripts/check-site.mjs`.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

<!-- GETTING STARTED -->
## Getting Started

### Prerequisites

Install the [.NET 11.0.100 SDK](https://dotnet.microsoft.com/download/dotnet/11.0). It builds both target frameworks; the .NET 10 SDK is not required. To run the suites on both frameworks, install the [.NET 10 runtime](https://dotnet.microsoft.com/download/dotnet/10.0) alongside the .NET 11 runtime included with the SDK. Check `dotnet --list-runtimes` for both `Microsoft.NETCore.App 10.x` and `11.x`. BenchmarkDotNet is restored with the solution.

### Installation

From a terminal:

```shell
git clone https://github.com/antomys/CuriousBenchmarks.git
cd CuriousBenchmarks
dotnet restore Benchmarks.sln
dotnet build Benchmarks.sln -c Release --no-restore
```

## Usage

From the repository root, choose a suite and specify the framework with `-f`. For example, smoke-test the same suite on each runtime:

```shell
dotnet run -c Release -f net10.0 --project src/main/Benchmarks.Enum -- --filter '*' --job dry --exporters json
dotnet run -c Release -f net11.0 --project src/main/Benchmarks.Enum -- --filter '*' --job dry --exporters json
```

The dry job checks that cases execute; use `--job short` for measurements. BenchmarkDotNet prints a summary and writes reports under `BenchmarkDotNet.Artifacts/results/`. Add `--artifacts <directory>` after `--` to keep the two runs separate.

[SortArrayByArray](src/main/Benchmarks.SortArrayByArray/README.MD) stops at 10,000 items by default. Set `BENCH_SORT_LARGE=1` before launching it to include 100,000 items; even a dry case at that size can take more than 35 minutes.

BenchmarkDotNet 0.15.8 recognizes runtimes only through .NET 10. On `net11.0` the suites select a .NET 11 toolchain for the generated benchmark process and disable parallel benchmark builds. The selected CLI job still applies; no extra flags are needed.
<p align="right">(<a href="#readme-top">back to top</a>)</p>


<!-- CONTRIBUTING -->
## Contributing

Contributions are what make the open source community such an amazing place to learn, inspire, and create. Any contributions you make are **greatly appreciated**.

If you have a suggestion that would make this better, please fork the repo and create a pull request. You can also simply open an issue with the tag "enhancement".
Don't forget to give the project a star! Thanks again!

1. Fork the Project
2. Create your Feature Branch (`git checkout -b feature/AmazingFeature`)
3. Commit your Changes (`git commit -m 'Add some AmazingFeature'`)
4. Push to the Branch (`git push origin feature/AmazingFeature`)
5. Open a Pull Request

<!-- LICENSE -->
## License

Distributed under the MIT License. See `LICENSE.txt` for more information.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

<!-- CONTACT -->
## Contact

Ihor Volokhovych - [@deqque13](https://t.me/deqque13) - igorvolokhovych@gmail.com

Project Link: [https://github.com/antomys/CuriousBenchmarks](https://github.com/antomys/CuriousBenchmarks)

<p align="right">(<a href="#readme-top">back to top</a>)</p>


<!-- ACKNOWLEDGMENTS -->
## Acknowledgments

* [Volodymyr Lyshenko](https://github.com/vovche)
   - Volodymyr has been instrumental in expanding the scope of our performance analyses by proposing numerous innovative and insightful benchmark scenarios. His suggestions have led to the inclusion of several new benchmarks that explore previously unexamined aspects of .NET performance. 
   - Through creative input, Volodymyr has helped broaden the range of .NET approaches and techniques covered in this repository, making it a more comprehensive resource for the developer community.
* [pro.net Telegram chat](https://t.me/pro_net)
   - The members of [pro.net Telegram chat](https://t.me/pro_net) have provided thorough reviews of benchmarks, offering critical insights that have significantly improved the quality and reliability of performance analyses. 
   - Their innovative suggestions have led to the inclusion of new benchmark scenarios and the refinement of existing ones, broadening the scope and relevance of our investigations. 
   - On numerous occasions, [pro.net Telegram chat](https://t.me/pro_net) experts have shared their deep knowledge of .NET internals, helping us understand and explain complex performance behaviors observed in our benchmarks.

<p align="right">(<a href="#readme-top">back to top</a>)</p>


<!-- MARKDOWN LINKS & IMAGES -->
<!-- https://www.markdownguide.org/basic-syntax/#reference-style-links -->
[contributors-shield]: https://img.shields.io/github/contributors/antomys/CuriousBenchmarks.svg?style=for-the-badge
[contributors-url]: https://github.com/antomys/CuriousBenchmarks/graphs/contributors
[forks-shield]: https://img.shields.io/github/forks/antomys/CuriousBenchmarks.svg?style=for-the-badge
[forks-url]: https://github.com/antomys/CuriousBenchmarks/network/members
[stars-shield]: https://img.shields.io/github/stars/antomys/CuriousBenchmarks.svg?style=for-the-badge
[stars-url]: https://github.com/antomys/CuriousBenchmarks/stargazers
[issues-shield]: https://img.shields.io/github/issues/antomys/CuriousBenchmarks.svg?style=for-the-badge
[issues-url]: https://github.com/antomys/CuriousBenchmarks/issues
[license-shield]: https://img.shields.io/github/license/antomys/CuriousBenchmarks.svg?style=for-the-badge
[license-url]: https://github.com/antomys/CuriousBenchmarks/blob/master/LICENSE.txt
[linkedin-shield]: https://img.shields.io/badge/-LinkedIn-black.svg?style=for-the-badge&logo=linkedin&colorB=555
[linkedin-url]: https://www.linkedin.com/in/ihor-volokhovych-23875217a/
[.NET]: https://img.shields.io/badge/-.NET%2010%20%7C%2011-blueviolet
