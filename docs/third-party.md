# Third-party software and assets

This inventory accompanies ClassAct 0.1.0. The [distributed notices](../public/third-party-notices.txt) reproduce licence texts and credits. The [npm lockfile](../package-lock.json) identifies archive URLs, integrity hashes, nested dependency paths and platform restrictions. Multiple installations of the same name and version share a row here. ClassAct's own licence is separate.

## What each distribution contains

- **Source** includes the two [vendored Python packages and four ONNX weights](../api/_vendor/README.md), modified print fonts, adapted icons, generated artwork, synthetic tests and sample data. The npm lockfile describes separate downloads. There is no Electron archive or installed Python environment in the source.
- **Web** adds JavaScript modules and workers, Workbox, font files, language resources and DuckDB WebAssembly. The application maps include upstream source. Preserve both distributed licence files when hosting the build.
- **Desktop** includes the web renderer without maps, the native collaboration runtime, updater, Electron and platform-specific installer components. Keep Electron’s two companion notices alongside the ClassAct notices. See the [release source recipe](../scripts/desktop/component-sources.sh) for library sources, changes and build references.
- **Hosted OCR** installs the Python requirements separately. CourtListener and RECAP supply external API responses and filings. Those works, remote services and the model training corpora are outside this distribution. Check their terms separately before reusing obtained material.
- **Development** installs test, build and packaging tools separately. PDF fixtures come from the ReportLab and Pillow generator. Analysis reference files contain numeric results from synthetic inputs, including comparisons with SciPy, scikit-learn and statsmodels. See the [reference generator](../scripts/analysis/reference/make_fixtures.py) for methods and tools. No external case corpus is required.

## Assets and embedded software

| Component | Supplied material and distribution conditions |
| --- | --- |
| Electron 45.4.1 | Desktop shell, Chromium, Node.js, V8, multimedia and native components. Retain the distribution’s `LICENSE.electron.txt` and `LICENSES.chromium.html`, which enumerate its component-specific terms. |
| DuckDB-Wasm 1.32.0 | Worker JavaScript and EH WebAssembly. The installed engine reports DuckDB v1.4.3 and the built-in core_functions extension. MIT plus the upstream embedded-library terms reproduced in the notices, including compression, parsing and formatting libraries. [Source notices](https://github.com/duckdb/duckdb/tree/d1dc88f950d456d72493df452dabdcd13aa413dd/third_party) |
| PDF.js | The renderer loads the PDF.js module and the separate browser worker. Preserve Apache-2.0 and the upstream QCMS and OpenJPEG codec credits. |
| PDF-lib and Fontkit | PDF construction, font shaping, subsetting and standard font metrics. The Fontkit distribution bundles additional code, including Google’s Brotli, Node contributors’ utilities and Unicode tooling. Preserve the embedded notices as well as the package terms. |
| Lucide and Feather | Adapted outline paths in the navigation and ribbon. ISC and MIT, including Feather attribution. Original upstream revision used for individual paths was not recorded. [Upstream licence](https://github.com/lucide-icons/lucide/blob/a0a9aa6f81ba6d9edce3d93eef9ca1326d24b3a0/LICENSE) |
| Geist, Geist Mono and Inter | Fontsource distributions supply local WOFF2 fonts to the renderer. Retain font copyright, reserved-name and OFL-1.1 notices. |
| ClassAct Print Serif, Sans and Mono | Twelve renamed and subsetted Liberation Fonts 2.1.5 faces embedded in filing PDFs. Preserve the upstream copyright, modification notice and OFL-1.1. [Font attribution and terms](../lib/pdf/fonts/OFL.txt) |
| jsRealB 5.6.0 | Guy Lapalme and collaborators at RALI, Université de Montréal. See [the exact revision and resource terms](#jsrealb-560) below. |
| RapidOCR models | PaddleOCR detection, orientation and recognition weights, redistributed as ONNX by RapidAI. Apache-2.0. Retain notices and credit upstream authors. [Model provenance](../api/_vendor/README.md) |
| RapidLayout CDLA | PicoDet layout weight supplied by RapidAI. The v1.2.0 model registry declares Apache-2.0. Preserve notices and identify modifications. The original CDLA training images are outside the distribution. [Publisher’s model card](https://www.modelscope.cn/models/RapidAI/RapidLayout/resolve/v1.2.0/README.md) |
| ClassAct-generated assets | Brand mark, app icons and installer artwork derive from the project's sources. The filing test PDFs, goldens and sample CSVs are synthetic fixtures. PDF output generates its sRGB profile from numeric primaries and tone curves. These are tracked separately from third-party models, icons and fonts. |

### jsRealB 5.6.0

The [npm archive](https://registry.npmjs.org/jsrealb/-/jsrealb-5.6.0.tgz) contains a UMD file with SHA-256 `014fb5c670b9b995da7cc2ff9447c9a14ea095e0b544dd5e8face818be4ae941`. It matches [the 5.6 distribution](https://github.com/rali-udem/jsRealB/blob/00fc40e22ca6c98741d4f8f6fbd67d81a93cff79/dist/jsRealB.js) byte for byte. The [npm metadata](https://registry.npmjs.org/jsrealb/5.6.0) declares ISC and points to `2ff51d0f`, whose dist file reports 5.5. The separately installed nested 4.6.5 is absent from the shared web chunk.

The matching revision places [source under Apache-2.0](https://github.com/rali-udem/jsRealB/blob/00fc40e22ca6c98741d4f8f6fbd67d81a93cff79/src/LICENSE.txt) and [data under CC BY 4.0](https://github.com/rali-udem/jsRealB/blob/00fc40e22ca6c98741d4f8f6fbd67d81a93cff79/data/LICENSE.txt). Both lexicons (33,362 English and 52,608 French entries) and both rule tables match the four JSON inputs imported by [Lexicon.js](https://github.com/rali-udem/jsRealB/blob/00fc40e22ca6c98741d4f8f6fbd67d81a93cff79/src/Lexicon.js). The [README](https://github.com/rali-udem/jsRealB/blob/00fc40e22ca6c98741d4f8f6fbd67d81a93cff79/README.md#licenses) also mentions CC BY-SA 4.0 in a paragraph about pyrealb. Both allow redistribution of unchanged resources with credit. The notices preserve the component-specific terms, the ISC declaration and the ShareAlike reference. Keep attribution, licence links, notices and change records. For shared adaptations honour ShareAlike unless the publisher clarifies otherwise.

The build converts and minifies the module for web delivery. The renderer and analysis worker share one copy. ClassAct selects English and adds “characteristic” and “outlier” in memory. It distributes no edited dictionary or rule file.

### Desktop runtime and installers

[Electron 45.4.1](https://github.com/electron/electron/blob/v45.4.1/DEPS) pins Chromium 156.0.8078.100, Node 24.22.3 and the macOS framework sources. Preserve the Electron and Chromium notices and the Node, Squirrel.Mac, Mantle, ReactiveObjC and Sparkle terms. The separate FFmpeg library uses LGPL-2.1-or-later. The [Chromium pin](https://github.com/chromium/chromium/blob/156.0.8078.100/DEPS) and [Electron patches](https://github.com/electron/electron/tree/v45.4.1/patches/ffmpeg) define its sources. Keep the corresponding source archive available alongside the downloads, including patch and build instructions. Preserve users’ rights to modify and relink covered libraries and to debug those modifications.

The locked builder uses [NSIS 3.0.4.1](https://github.com/electron-userland/electron-builder-binaries/releases/tag/nsis-3.0.4.1) and [NSIS resources 3.4.1](https://github.com/electron-userland/electron-builder-binaries/releases/tag/nsis-resources-3.4.1) for Windows. The [AppImage toolset 12.0.1](https://github.com/electron-userland/electron-builder-binaries/releases/tag/appimage-12.0.1) supplies [AppImageKit](https://github.com/AppImage/AppImageKit/tree/effcebc1d81c5e174a48b870cb420f490fb5fb4d) and Squashfuse. Its x64 image also carries six unmodified Ubuntu shared libraries. The notices identify the matching binary packages. Keep their source packages and Debian changes with the release, including GPL and LGPL terms. System packages referenced by DEB dependency fields are installed separately.

The [Windows installer supplement](../build/nsis/windows-notices.txt) records exact plug-in hashes. StdUtils 1.14 and Nsis7z 19.00 use LGPL terms, with separate licences for embedded code. UAC is under Zlib. The stock templates called [WinShell](https://nsis.sourceforge.io/WinShell_plug-in), whose author describes it as freeware. The original download and the [toolchain maintainer's licence review](https://github.com/electron-userland/electron-builder-binaries/issues/248) supply no redistribution terms for it. ClassAct replaces those template calls with the standard NSIS System plug-in and the same Windows shell operations. The installer and its embedded uninstaller are checked for absence of WinShell.dll. nsProcess is also absent.

### Native desktop libraries

The macOS x64 archive contains seven N-API add-ons. Their source manifests identify the native code behind the npm wrappers. The combined notices preserve the upstream licences, including RocksDB’s alternative terms and its LevelDB attribution. The upstream prebuilds are supplied by their npm publishers.

| Add-on | Linked or embedded source |
| --- | --- |
| fs-native-extensions | libuv |
| quickbit-native | libquickbit, libjstl |
| rabin-native | librabin |
| rocksdb-native | librocksdb, libjstl, libuv and Facebook RocksDB 10.5.1 with the wrapper’s patches |
| simdle-native | libsimdle, libjstl |
| sodium-native | libsodium, libjstl |
| udx-native | libudx, libjstl |

Source revisions appear in the npm packages’ CMake manifests. [holepunchto/libjstl at 18901832](https://github.com/holepunchto/libjstl/tree/189018323a9ac6700ab7fdde76d3f53812e56b2b) · [holepunchto/libjstl at 77770164](https://github.com/holepunchto/libjstl/tree/77770164612fe05adf5ba04d6b0173fabb137ffe) · [holepunchto/libjstl at 7e31e679](https://github.com/holepunchto/libjstl/tree/7e31e679408eccad8a925eb29a2f1f6da97aae82) · [holepunchto/libquickbit at 5ecf9089](https://github.com/holepunchto/libquickbit/tree/5ecf90893fab9ad0a35b3bb96eeaf811a6ed1ee5) · [holepunchto/librabin at 2e4f70b8](https://github.com/holepunchto/librabin/tree/2e4f70b8fa4b16cb52df525f4dc07e40fbbc150e) · [holepunchto/librocksdb at 918a4ebd](https://github.com/holepunchto/librocksdb/tree/918a4ebd7ed1c0571bec5779c10f1bceb623544a) · [holepunchto/libsimdle at 014ad4ec](https://github.com/holepunchto/libsimdle/tree/014ad4ec6e81063632b57178f15afa8b6f5f0ebc) · [holepunchto/libudx at 040a316f](https://github.com/holepunchto/libudx/tree/040a316f300aa47ed5223de53eea91d90d00748b) · [jedisct1/libsodium at 79a59b7a](https://github.com/jedisct1/libsodium/tree/79a59b7a0ace344ccf02e82e8609c88974e76a3b) · [libuv/libuv at 5152db2c](https://github.com/libuv/libuv/tree/5152db2cbfeb5582e9c27c5ea1dba2cd9e10759b) · [facebook/rocksdb at c007dd1d](https://github.com/facebook/rocksdb/tree/c007dd1da63fadc6bd0f34c7b8314cc29e7a42bd)

### Model fingerprints

| File | SHA-256 |
| --- | --- |
| layout_cdla.onnx | `25b1f27ec56aa932a48f30cbd6293c358a156280f4b20b0a973bab210c39f62c` |
| ch_PP-OCRv4_det_infer.onnx | `d2a7720d45a54257208b1e13e36a8479894cb74155a5efe29462512d42f49da9` |
| ch_PP-OCRv4_rec_infer.onnx | `48fc40f24f6d2a207a2b1091d3437eb3cc3eb6b676dc3ef9c37384005483683b` |
| ch_ppocr_mobile_v2.0_cls_infer.onnx | `e47acedf663230f8863ff1ab0e64dd2d82b838fceb5957146dab185a89d6215c` |

## Python OCR runtime

The table covers the pinned Python requirements, dependencies recorded in the Linux x64 Python 3.13 installation, and two vendored packages. Wheel distributions can include separately licensed native components. Preserve their installed licence directories, third-party notices and any applicable source or relinking obligations when redistributing wheels. For example, Shapely wheels include GEOS and OpenCV wheels include multimedia libraries. The web and Electron renderers do not ship these wheels.

| Distribution | Version | Upstream licence declaration |
| --- | --- | --- |
| [antlr4-python3-runtime](https://pypi.org/project/antlr4-python3-runtime/4.9.3/) | 4.9.3 | BSD (see distribution licence) |
| [certifi](https://pypi.org/project/certifi/2026.7.22/) | 2026.7.22 | MPL-2.0 |
| [charset-normalizer](https://pypi.org/project/charset-normalizer/3.5.1/) | 3.5.1 | MIT |
| [colorlog](https://pypi.org/project/colorlog/6.12.0/) | 6.12.0 | MIT |
| [flatbuffers](https://pypi.org/project/flatbuffers/25.12.19/) | 25.12.19 | Apache-2.0 |
| [idna](https://pypi.org/project/idna/3.19/) | 3.19 | BSD-3-Clause |
| [numpy](https://pypi.org/project/numpy/2.5.2/) | 2.5.2 | BSD-3-Clause AND 0BSD AND MIT AND Zlib AND CC0-1.0 |
| [omegaconf](https://pypi.org/project/omegaconf/2.3.1/) | 2.3.1 | BSD-3-Clause |
| [onnxruntime](https://pypi.org/project/onnxruntime/1.29.0/) | 1.29.0 | MIT, see ThirdPartyNotices |
| [opencv-python-headless](https://pypi.org/project/opencv-python-headless/4.10.0.84/) | 4.10.0.84 | Apache-2.0 (OpenCV), see wheel notices |
| [packaging](https://pypi.org/project/packaging/26.4/) | 26.4 | Apache-2.0 OR BSD-2-Clause |
| [pillow](https://pypi.org/project/pillow/12.3.0/) | 12.3.0 | MIT-CMU |
| [protobuf](https://pypi.org/project/protobuf/7.37.0/) | 7.37.0 | BSD-3-Clause |
| [pyclipper](https://pypi.org/project/pyclipper/1.4.0/) | 1.4.0 | MIT |
| [pyyaml](https://pypi.org/project/pyyaml/6.0.3/) | 6.0.3 | MIT |
| [rapid-layout](https://pypi.org/project/rapid-layout/1.2.1/) | 1.2.1 | Apache-2.0 |
| [rapidocr-onnxruntime](https://pypi.org/project/rapidocr-onnxruntime/1.4.4/) | 1.4.4 | Apache-2.0 |
| [requests](https://pypi.org/project/requests/2.34.2/) | 2.34.2 | Apache-2.0 |
| [shapely](https://pypi.org/project/shapely/2.1.2/) | 2.1.2 | BSD-3-Clause plus GEOS in wheels |
| [six](https://pypi.org/project/six/1.17.0/) | 1.17.0 | MIT |
| [tqdm](https://pypi.org/project/tqdm/4.70.0/) | 4.70.0 | MPL-2.0 AND MIT |
| [urllib3](https://pypi.org/project/urllib3/2.7.0/) | 2.7.0 | MIT |

## npm packages

**Web** identifies a component in the renderer, worker, service worker or web assets. **Desktop** identifies dependencies used by the packaged desktop runtime. Desktop also includes the web distribution. **Tooling / other targets** covers installation, build, tests and platform-specific packages outside that observed runtime. Versions and source archive hashes are pinned in the lockfile. Subpackages embedded in compiled upstream distributions can have different terms from the enclosing package.

| Component | Version | Declared licence | Distribution |
| --- | --- | --- | --- |
| [@apideck/better-ajv-errors](https://www.npmjs.com/package/@apideck/better-ajv-errors/v/0.3.7) | 0.3.7 | MIT | Tooling / other targets |
| [@babel/code-frame](https://www.npmjs.com/package/@babel/code-frame/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/compat-data](https://www.npmjs.com/package/@babel/compat-data/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/core](https://www.npmjs.com/package/@babel/core/v/7.29.13) | 7.29.13 | MIT | Tooling / other targets |
| [@babel/generator](https://www.npmjs.com/package/@babel/generator/v/7.29.14) | 7.29.14 | MIT | Tooling / other targets |
| [@babel/helper-annotate-as-pure](https://www.npmjs.com/package/@babel/helper-annotate-as-pure/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/helper-compilation-targets](https://www.npmjs.com/package/@babel/helper-compilation-targets/v/7.29.13) | 7.29.13 | MIT | Tooling / other targets |
| [@babel/helper-create-class-features-plugin](https://www.npmjs.com/package/@babel/helper-create-class-features-plugin/v/7.29.13) | 7.29.13 | MIT | Tooling / other targets |
| [@babel/helper-create-regexp-features-plugin](https://www.npmjs.com/package/@babel/helper-create-regexp-features-plugin/v/7.29.14) | 7.29.14 | MIT | Tooling / other targets |
| [@babel/helper-define-polyfill-provider](https://www.npmjs.com/package/@babel/helper-define-polyfill-provider/v/0.6.8) | 0.6.8 | MIT | Tooling / other targets |
| [@babel/helper-globals](https://www.npmjs.com/package/@babel/helper-globals/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/helper-member-expression-to-functions](https://www.npmjs.com/package/@babel/helper-member-expression-to-functions/v/7.29.14) | 7.29.14 | MIT | Tooling / other targets |
| [@babel/helper-module-imports](https://www.npmjs.com/package/@babel/helper-module-imports/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/helper-module-transforms](https://www.npmjs.com/package/@babel/helper-module-transforms/v/7.29.14) | 7.29.14 | MIT | Tooling / other targets |
| [@babel/helper-optimise-call-expression](https://www.npmjs.com/package/@babel/helper-optimise-call-expression/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/helper-plugin-utils](https://www.npmjs.com/package/@babel/helper-plugin-utils/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/helper-remap-async-to-generator](https://www.npmjs.com/package/@babel/helper-remap-async-to-generator/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/helper-replace-supers](https://www.npmjs.com/package/@babel/helper-replace-supers/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/helper-skip-transparent-expression-wrappers](https://www.npmjs.com/package/@babel/helper-skip-transparent-expression-wrappers/v/7.29.13) | 7.29.13 | MIT | Tooling / other targets |
| [@babel/helper-string-parser](https://www.npmjs.com/package/@babel/helper-string-parser/v/7.29.14) | 7.29.14 | MIT | Tooling / other targets |
| [@babel/helper-validator-identifier](https://www.npmjs.com/package/@babel/helper-validator-identifier/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/helper-validator-option](https://www.npmjs.com/package/@babel/helper-validator-option/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/helper-wrap-function](https://www.npmjs.com/package/@babel/helper-wrap-function/v/7.29.14) | 7.29.14 | MIT | Tooling / other targets |
| [@babel/helpers](https://www.npmjs.com/package/@babel/helpers/v/7.29.14) | 7.29.14 | MIT | Tooling / other targets |
| [@babel/parser](https://www.npmjs.com/package/@babel/parser/v/7.29.14) | 7.29.14 | MIT | Tooling / other targets |
| [@babel/plugin-bugfix-firefox-class-in-computed-class-key](https://www.npmjs.com/package/@babel/plugin-bugfix-firefox-class-in-computed-class-key/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-bugfix-safari-class-field-initializer-scope](https://www.npmjs.com/package/@babel/plugin-bugfix-safari-class-field-initializer-scope/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-bugfix-safari-id-destructuring-collision-in-function-expression](https://www.npmjs.com/package/@babel/plugin-bugfix-safari-id-destructuring-collision-in-function-expression/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-bugfix-safari-rest-destructuring-rhs-array](https://www.npmjs.com/package/@babel/plugin-bugfix-safari-rest-destructuring-rhs-array/v/7.29.13) | 7.29.13 | MIT | Tooling / other targets |
| [@babel/plugin-bugfix-v8-spread-parameters-in-optional-chaining](https://www.npmjs.com/package/@babel/plugin-bugfix-v8-spread-parameters-in-optional-chaining/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-bugfix-v8-static-class-fields-redefine-readonly](https://www.npmjs.com/package/@babel/plugin-bugfix-v8-static-class-fields-redefine-readonly/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-proposal-private-property-in-object](https://www.npmjs.com/package/@babel/plugin-proposal-private-property-in-object/v/7.21.0-placeholder-for-preset-env.2) | 7.21.0-placeholder-for-preset-env.2 | MIT | Tooling / other targets |
| [@babel/plugin-syntax-import-assertions](https://www.npmjs.com/package/@babel/plugin-syntax-import-assertions/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-syntax-import-attributes](https://www.npmjs.com/package/@babel/plugin-syntax-import-attributes/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-syntax-unicode-sets-regex](https://www.npmjs.com/package/@babel/plugin-syntax-unicode-sets-regex/v/7.18.6) | 7.18.6 | MIT | Tooling / other targets |
| [@babel/plugin-transform-arrow-functions](https://www.npmjs.com/package/@babel/plugin-transform-arrow-functions/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-async-generator-functions](https://www.npmjs.com/package/@babel/plugin-transform-async-generator-functions/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-async-to-generator](https://www.npmjs.com/package/@babel/plugin-transform-async-to-generator/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-block-scoped-functions](https://www.npmjs.com/package/@babel/plugin-transform-block-scoped-functions/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-block-scoping](https://www.npmjs.com/package/@babel/plugin-transform-block-scoping/v/7.29.13) | 7.29.13 | MIT | Tooling / other targets |
| [@babel/plugin-transform-class-properties](https://www.npmjs.com/package/@babel/plugin-transform-class-properties/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-class-static-block](https://www.npmjs.com/package/@babel/plugin-transform-class-static-block/v/7.29.14) | 7.29.14 | MIT | Tooling / other targets |
| [@babel/plugin-transform-classes](https://www.npmjs.com/package/@babel/plugin-transform-classes/v/7.29.11) | 7.29.11 | MIT | Tooling / other targets |
| [@babel/plugin-transform-computed-properties](https://www.npmjs.com/package/@babel/plugin-transform-computed-properties/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-destructuring](https://www.npmjs.com/package/@babel/plugin-transform-destructuring/v/7.29.13) | 7.29.13 | MIT | Tooling / other targets |
| [@babel/plugin-transform-dotall-regex](https://www.npmjs.com/package/@babel/plugin-transform-dotall-regex/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-duplicate-keys](https://www.npmjs.com/package/@babel/plugin-transform-duplicate-keys/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-duplicate-named-capturing-groups-regex](https://www.npmjs.com/package/@babel/plugin-transform-duplicate-named-capturing-groups-regex/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-dynamic-import](https://www.npmjs.com/package/@babel/plugin-transform-dynamic-import/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-explicit-resource-management](https://www.npmjs.com/package/@babel/plugin-transform-explicit-resource-management/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-exponentiation-operator](https://www.npmjs.com/package/@babel/plugin-transform-exponentiation-operator/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-export-namespace-from](https://www.npmjs.com/package/@babel/plugin-transform-export-namespace-from/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-for-of](https://www.npmjs.com/package/@babel/plugin-transform-for-of/v/7.29.13) | 7.29.13 | MIT | Tooling / other targets |
| [@babel/plugin-transform-function-name](https://www.npmjs.com/package/@babel/plugin-transform-function-name/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-json-strings](https://www.npmjs.com/package/@babel/plugin-transform-json-strings/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-literals](https://www.npmjs.com/package/@babel/plugin-transform-literals/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-logical-assignment-operators](https://www.npmjs.com/package/@babel/plugin-transform-logical-assignment-operators/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-member-expression-literals](https://www.npmjs.com/package/@babel/plugin-transform-member-expression-literals/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-modules-amd](https://www.npmjs.com/package/@babel/plugin-transform-modules-amd/v/7.29.14) | 7.29.14 | MIT | Tooling / other targets |
| [@babel/plugin-transform-modules-commonjs](https://www.npmjs.com/package/@babel/plugin-transform-modules-commonjs/v/7.29.14) | 7.29.14 | MIT | Tooling / other targets |
| [@babel/plugin-transform-modules-systemjs](https://www.npmjs.com/package/@babel/plugin-transform-modules-systemjs/v/7.29.8) | 7.29.8 | MIT | Tooling / other targets |
| [@babel/plugin-transform-modules-umd](https://www.npmjs.com/package/@babel/plugin-transform-modules-umd/v/7.29.14) | 7.29.14 | MIT | Tooling / other targets |
| [@babel/plugin-transform-named-capturing-groups-regex](https://www.npmjs.com/package/@babel/plugin-transform-named-capturing-groups-regex/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-new-target](https://www.npmjs.com/package/@babel/plugin-transform-new-target/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-nullish-coalescing-operator](https://www.npmjs.com/package/@babel/plugin-transform-nullish-coalescing-operator/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-numeric-separator](https://www.npmjs.com/package/@babel/plugin-transform-numeric-separator/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-object-rest-spread](https://www.npmjs.com/package/@babel/plugin-transform-object-rest-spread/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-object-super](https://www.npmjs.com/package/@babel/plugin-transform-object-super/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-optional-catch-binding](https://www.npmjs.com/package/@babel/plugin-transform-optional-catch-binding/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-optional-chaining](https://www.npmjs.com/package/@babel/plugin-transform-optional-chaining/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-parameters](https://www.npmjs.com/package/@babel/plugin-transform-parameters/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-private-methods](https://www.npmjs.com/package/@babel/plugin-transform-private-methods/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-private-property-in-object](https://www.npmjs.com/package/@babel/plugin-transform-private-property-in-object/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-property-literals](https://www.npmjs.com/package/@babel/plugin-transform-property-literals/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-regenerator](https://www.npmjs.com/package/@babel/plugin-transform-regenerator/v/7.29.8) | 7.29.8 | MIT | Tooling / other targets |
| [@babel/plugin-transform-regexp-modifiers](https://www.npmjs.com/package/@babel/plugin-transform-regexp-modifiers/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-reserved-words](https://www.npmjs.com/package/@babel/plugin-transform-reserved-words/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-shorthand-properties](https://www.npmjs.com/package/@babel/plugin-transform-shorthand-properties/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-spread](https://www.npmjs.com/package/@babel/plugin-transform-spread/v/7.29.11) | 7.29.11 | MIT | Tooling / other targets |
| [@babel/plugin-transform-sticky-regex](https://www.npmjs.com/package/@babel/plugin-transform-sticky-regex/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-template-literals](https://www.npmjs.com/package/@babel/plugin-transform-template-literals/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-typeof-symbol](https://www.npmjs.com/package/@babel/plugin-transform-typeof-symbol/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-unicode-escapes](https://www.npmjs.com/package/@babel/plugin-transform-unicode-escapes/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-unicode-property-regex](https://www.npmjs.com/package/@babel/plugin-transform-unicode-property-regex/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-unicode-regex](https://www.npmjs.com/package/@babel/plugin-transform-unicode-regex/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/plugin-transform-unicode-sets-regex](https://www.npmjs.com/package/@babel/plugin-transform-unicode-sets-regex/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/preset-env](https://www.npmjs.com/package/@babel/preset-env/v/7.29.14) | 7.29.14 | MIT | Tooling / other targets |
| [@babel/preset-modules](https://www.npmjs.com/package/@babel/preset-modules/v/0.1.6-no-external-plugins) | 0.1.6-no-external-plugins | MIT | Tooling / other targets |
| [@babel/runtime](https://www.npmjs.com/package/@babel/runtime/v/7.29.14) | 7.29.14 | MIT | Tooling / other targets |
| [@babel/template](https://www.npmjs.com/package/@babel/template/v/7.29.7) | 7.29.7 | MIT | Tooling / other targets |
| [@babel/traverse](https://www.npmjs.com/package/@babel/traverse/v/7.29.14) | 7.29.14 | MIT | Tooling / other targets |
| [@babel/types](https://www.npmjs.com/package/@babel/types/v/7.29.14) | 7.29.14 | MIT | Tooling / other targets |
| [@cacheable/memory](https://www.npmjs.com/package/@cacheable/memory/v/2.2.0) | 2.2.0 | MIT | Tooling / other targets |
| [@cacheable/utils](https://www.npmjs.com/package/@cacheable/utils/v/2.5.0) | 2.5.0 | MIT | Tooling / other targets |
| [@csstools/css-parser-algorithms](https://www.npmjs.com/package/@csstools/css-parser-algorithms/v/3.0.5) | 3.0.5 | MIT | Tooling / other targets |
| [@csstools/css-syntax-patches-for-csstree](https://www.npmjs.com/package/@csstools/css-syntax-patches-for-csstree/v/1.1.16) | 1.1.16 | MIT-0 | Tooling / other targets |
| [@csstools/css-tokenizer](https://www.npmjs.com/package/@csstools/css-tokenizer/v/3.0.4) | 3.0.4 | MIT | Tooling / other targets |
| [@csstools/media-query-list-parser](https://www.npmjs.com/package/@csstools/media-query-list-parser/v/4.0.3) | 4.0.3 | MIT | Tooling / other targets |
| [@csstools/selector-specificity](https://www.npmjs.com/package/@csstools/selector-specificity/v/5.0.0) | 5.0.0 | MIT-0 | Tooling / other targets |
| [@dual-bundle/import-meta-resolve](https://www.npmjs.com/package/@dual-bundle/import-meta-resolve/v/4.2.1) | 4.2.1 | MIT | Tooling / other targets |
| [@duckdb/duckdb-wasm](https://www.npmjs.com/package/@duckdb/duckdb-wasm/v/1.32.0) | 1.32.0 | MIT | Web |
| [@electron-internal/extract-zip](https://www.npmjs.com/package/@electron-internal/extract-zip/v/1.0.10) | 1.0.10 | MIT | Tooling / other targets |
| [@electron/asar](https://www.npmjs.com/package/@electron/asar/v/3.4.1) | 3.4.1 | MIT | Tooling / other targets |
| [@electron/fuses](https://www.npmjs.com/package/@electron/fuses/v/1.8.0) | 1.8.0 | MIT | Tooling / other targets |
| [@electron/get](https://www.npmjs.com/package/@electron/get/v/3.1.0) | 3.1.0 | MIT | Tooling / other targets |
| [@electron/get](https://www.npmjs.com/package/@electron/get/v/5.1.0) | 5.1.0 | MIT | Tooling / other targets |
| [@electron/notarize](https://www.npmjs.com/package/@electron/notarize/v/2.5.0) | 2.5.0 | MIT | Tooling / other targets |
| [@electron/osx-sign](https://www.npmjs.com/package/@electron/osx-sign/v/1.3.3) | 1.3.3 | BSD-2-Clause | Tooling / other targets |
| [@electron/rebuild](https://www.npmjs.com/package/@electron/rebuild/v/4.2.1) | 4.2.1 | MIT | Tooling / other targets |
| [@electron/universal](https://www.npmjs.com/package/@electron/universal/v/2.0.3) | 2.0.3 | MIT | Tooling / other targets |
| [@electron/windows-sign](https://www.npmjs.com/package/@electron/windows-sign/v/1.2.2) | 1.2.2 | BSD-2-Clause | Tooling / other targets |
| [@esbuild/aix-ppc64](https://www.npmjs.com/package/@esbuild/aix-ppc64/v/0.21.5) | 0.21.5 | MIT | Tooling / other targets |
| [@esbuild/android-arm](https://www.npmjs.com/package/@esbuild/android-arm/v/0.21.5) | 0.21.5 | MIT | Tooling / other targets |
| [@esbuild/android-arm64](https://www.npmjs.com/package/@esbuild/android-arm64/v/0.21.5) | 0.21.5 | MIT | Tooling / other targets |
| [@esbuild/android-x64](https://www.npmjs.com/package/@esbuild/android-x64/v/0.21.5) | 0.21.5 | MIT | Tooling / other targets |
| [@esbuild/darwin-arm64](https://www.npmjs.com/package/@esbuild/darwin-arm64/v/0.21.5) | 0.21.5 | MIT | Tooling / other targets |
| [@esbuild/darwin-x64](https://www.npmjs.com/package/@esbuild/darwin-x64/v/0.21.5) | 0.21.5 | MIT | Tooling / other targets |
| [@esbuild/freebsd-arm64](https://www.npmjs.com/package/@esbuild/freebsd-arm64/v/0.21.5) | 0.21.5 | MIT | Tooling / other targets |
| [@esbuild/freebsd-x64](https://www.npmjs.com/package/@esbuild/freebsd-x64/v/0.21.5) | 0.21.5 | MIT | Tooling / other targets |
| [@esbuild/linux-arm](https://www.npmjs.com/package/@esbuild/linux-arm/v/0.21.5) | 0.21.5 | MIT | Tooling / other targets |
| [@esbuild/linux-arm64](https://www.npmjs.com/package/@esbuild/linux-arm64/v/0.21.5) | 0.21.5 | MIT | Tooling / other targets |
| [@esbuild/linux-ia32](https://www.npmjs.com/package/@esbuild/linux-ia32/v/0.21.5) | 0.21.5 | MIT | Tooling / other targets |
| [@esbuild/linux-loong64](https://www.npmjs.com/package/@esbuild/linux-loong64/v/0.21.5) | 0.21.5 | MIT | Tooling / other targets |
| [@esbuild/linux-mips64el](https://www.npmjs.com/package/@esbuild/linux-mips64el/v/0.21.5) | 0.21.5 | MIT | Tooling / other targets |
| [@esbuild/linux-ppc64](https://www.npmjs.com/package/@esbuild/linux-ppc64/v/0.21.5) | 0.21.5 | MIT | Tooling / other targets |
| [@esbuild/linux-riscv64](https://www.npmjs.com/package/@esbuild/linux-riscv64/v/0.21.5) | 0.21.5 | MIT | Tooling / other targets |
| [@esbuild/linux-s390x](https://www.npmjs.com/package/@esbuild/linux-s390x/v/0.21.5) | 0.21.5 | MIT | Tooling / other targets |
| [@esbuild/linux-x64](https://www.npmjs.com/package/@esbuild/linux-x64/v/0.21.5) | 0.21.5 | MIT | Tooling / other targets |
| [@esbuild/netbsd-x64](https://www.npmjs.com/package/@esbuild/netbsd-x64/v/0.21.5) | 0.21.5 | MIT | Tooling / other targets |
| [@esbuild/openbsd-x64](https://www.npmjs.com/package/@esbuild/openbsd-x64/v/0.21.5) | 0.21.5 | MIT | Tooling / other targets |
| [@esbuild/sunos-x64](https://www.npmjs.com/package/@esbuild/sunos-x64/v/0.21.5) | 0.21.5 | MIT | Tooling / other targets |
| [@esbuild/win32-arm64](https://www.npmjs.com/package/@esbuild/win32-arm64/v/0.21.5) | 0.21.5 | MIT | Tooling / other targets |
| [@esbuild/win32-ia32](https://www.npmjs.com/package/@esbuild/win32-ia32/v/0.21.5) | 0.21.5 | MIT | Tooling / other targets |
| [@esbuild/win32-x64](https://www.npmjs.com/package/@esbuild/win32-x64/v/0.21.5) | 0.21.5 | MIT | Tooling / other targets |
| [@fontsource-variable/geist](https://www.npmjs.com/package/@fontsource-variable/geist/v/5.3.0) | 5.3.0 | OFL-1.1 | Web |
| [@fontsource-variable/geist-mono](https://www.npmjs.com/package/@fontsource-variable/geist-mono/v/5.3.0) | 5.3.0 | OFL-1.1 | Web |
| [@fontsource-variable/inter](https://www.npmjs.com/package/@fontsource-variable/inter/v/5.3.0) | 5.3.0 | OFL-1.1 | Web |
| [@hyperswarm/secret-stream](https://www.npmjs.com/package/@hyperswarm/secret-stream/v/6.9.2) | 6.9.2 | Apache-2.0 | Desktop |
| [@isaacs/cliui](https://www.npmjs.com/package/@isaacs/cliui/v/9.0.0) | 9.0.0 | BlueOak-1.0.0 | Tooling / other targets |
| [@isaacs/fs-minipass](https://www.npmjs.com/package/@isaacs/fs-minipass/v/4.0.1) | 4.0.1 | ISC | Tooling / other targets |
| [@jridgewell/gen-mapping](https://www.npmjs.com/package/@jridgewell/gen-mapping/v/0.3.13) | 0.3.13 | MIT | Tooling / other targets |
| [@jridgewell/remapping](https://www.npmjs.com/package/@jridgewell/remapping/v/2.3.5) | 2.3.5 | MIT | Tooling / other targets |
| [@jridgewell/resolve-uri](https://www.npmjs.com/package/@jridgewell/resolve-uri/v/3.1.3) | 3.1.3 | MIT | Tooling / other targets |
| [@jridgewell/source-map](https://www.npmjs.com/package/@jridgewell/source-map/v/0.3.11) | 0.3.11 | MIT | Tooling / other targets |
| [@jridgewell/sourcemap-codec](https://www.npmjs.com/package/@jridgewell/sourcemap-codec/v/1.6.0) | 1.6.0 | MIT | Tooling / other targets |
| [@jridgewell/trace-mapping](https://www.npmjs.com/package/@jridgewell/trace-mapping/v/0.3.31) | 0.3.31 | MIT | Tooling / other targets |
| [@keyv/bigmap](https://www.npmjs.com/package/@keyv/bigmap/v/1.3.1) | 1.3.1 | MIT | Tooling / other targets |
| [@keyv/serialize](https://www.npmjs.com/package/@keyv/serialize/v/1.1.1) | 1.1.1 | MIT | Tooling / other targets |
| [@malept/cross-spawn-promise](https://www.npmjs.com/package/@malept/cross-spawn-promise/v/2.0.0) | 2.0.0 | Apache-2.0 | Tooling / other targets |
| [@malept/flatpak-bundler](https://www.npmjs.com/package/@malept/flatpak-bundler/v/0.4.0) | 0.4.0 | MIT | Tooling / other targets |
| [@napi-rs/canvas](https://www.npmjs.com/package/@napi-rs/canvas/v/0.1.100) | 0.1.100 | MIT | Tooling / other targets |
| [@napi-rs/canvas-android-arm64](https://www.npmjs.com/package/@napi-rs/canvas-android-arm64/v/0.1.100) | 0.1.100 | MIT | Tooling / other targets |
| [@napi-rs/canvas-darwin-arm64](https://www.npmjs.com/package/@napi-rs/canvas-darwin-arm64/v/0.1.100) | 0.1.100 | MIT | Tooling / other targets |
| [@napi-rs/canvas-darwin-x64](https://www.npmjs.com/package/@napi-rs/canvas-darwin-x64/v/0.1.100) | 0.1.100 | MIT | Tooling / other targets |
| [@napi-rs/canvas-linux-arm-gnueabihf](https://www.npmjs.com/package/@napi-rs/canvas-linux-arm-gnueabihf/v/0.1.100) | 0.1.100 | MIT | Tooling / other targets |
| [@napi-rs/canvas-linux-arm64-gnu](https://www.npmjs.com/package/@napi-rs/canvas-linux-arm64-gnu/v/0.1.100) | 0.1.100 | MIT | Tooling / other targets |
| [@napi-rs/canvas-linux-arm64-musl](https://www.npmjs.com/package/@napi-rs/canvas-linux-arm64-musl/v/0.1.100) | 0.1.100 | MIT | Tooling / other targets |
| [@napi-rs/canvas-linux-riscv64-gnu](https://www.npmjs.com/package/@napi-rs/canvas-linux-riscv64-gnu/v/0.1.100) | 0.1.100 | MIT | Tooling / other targets |
| [@napi-rs/canvas-linux-x64-gnu](https://www.npmjs.com/package/@napi-rs/canvas-linux-x64-gnu/v/0.1.100) | 0.1.100 | MIT | Tooling / other targets |
| [@napi-rs/canvas-linux-x64-musl](https://www.npmjs.com/package/@napi-rs/canvas-linux-x64-musl/v/0.1.100) | 0.1.100 | MIT | Tooling / other targets |
| [@napi-rs/canvas-win32-arm64-msvc](https://www.npmjs.com/package/@napi-rs/canvas-win32-arm64-msvc/v/0.1.100) | 0.1.100 | MIT | Tooling / other targets |
| [@napi-rs/canvas-win32-x64-msvc](https://www.npmjs.com/package/@napi-rs/canvas-win32-x64-msvc/v/0.1.100) | 0.1.100 | MIT | Tooling / other targets |
| [@napi-rs/lzma-linux-x64-gnu](https://www.npmjs.com/package/@napi-rs/lzma-linux-x64-gnu/v/1.5.1) | 1.5.1 | MIT | Tooling / other targets |
| [@noble/hashes](https://www.npmjs.com/package/@noble/hashes/v/1.8.0) | 1.8.0 | MIT | Tooling / other targets |
| [@nodelib/fs.scandir](https://www.npmjs.com/package/@nodelib/fs.scandir/v/2.1.5) | 2.1.5 | MIT | Tooling / other targets |
| [@nodelib/fs.stat](https://www.npmjs.com/package/@nodelib/fs.stat/v/2.0.5) | 2.0.5 | MIT | Tooling / other targets |
| [@nodelib/fs.walk](https://www.npmjs.com/package/@nodelib/fs.walk/v/1.2.8) | 1.2.8 | MIT | Tooling / other targets |
| [@pdf-lib/fontkit](https://www.npmjs.com/package/@pdf-lib/fontkit/v/1.1.1) | 1.1.1 | MIT | Web |
| [@pdf-lib/standard-fonts](https://www.npmjs.com/package/@pdf-lib/standard-fonts/v/1.0.0) | 1.0.0 | MIT | Web |
| [@pdf-lib/upng](https://www.npmjs.com/package/@pdf-lib/upng/v/1.0.1) | 1.0.1 | MIT | Web |
| [@peculiar/asn1-schema](https://www.npmjs.com/package/@peculiar/asn1-schema/v/2.11.1) | 2.11.1 | MIT | Tooling / other targets |
| [@peculiar/json-schema](https://www.npmjs.com/package/@peculiar/json-schema/v/1.1.12) | 1.1.12 | MIT | Tooling / other targets |
| [@peculiar/utils](https://www.npmjs.com/package/@peculiar/utils/v/2.0.3) | 2.0.3 | MIT | Tooling / other targets |
| [@peculiar/webcrypto](https://www.npmjs.com/package/@peculiar/webcrypto/v/1.7.2) | 1.7.2 | MIT | Tooling / other targets |
| [@playwright/test](https://www.npmjs.com/package/@playwright/test/v/1.65.1) | 1.65.1 | Apache-2.0 | Tooling / other targets |
| [@rollup/plugin-babel](https://www.npmjs.com/package/@rollup/plugin-babel/v/6.1.0) | 6.1.0 | MIT | Tooling / other targets |
| [@rollup/plugin-node-resolve](https://www.npmjs.com/package/@rollup/plugin-node-resolve/v/16.0.3) | 16.0.3 | MIT | Tooling / other targets |
| [@rollup/plugin-replace](https://www.npmjs.com/package/@rollup/plugin-replace/v/6.0.3) | 6.0.3 | MIT | Tooling / other targets |
| [@rollup/plugin-terser](https://www.npmjs.com/package/@rollup/plugin-terser/v/1.0.2) | 1.0.2 | MIT | Tooling / other targets |
| [@rollup/pluginutils](https://www.npmjs.com/package/@rollup/pluginutils/v/5.5.1) | 5.5.1 | MIT | Tooling / other targets |
| [@rollup/rollup-android-arm-eabi](https://www.npmjs.com/package/@rollup/rollup-android-arm-eabi/v/4.63.0) | 4.63.0 | MIT | Tooling / other targets |
| [@rollup/rollup-android-arm64](https://www.npmjs.com/package/@rollup/rollup-android-arm64/v/4.63.0) | 4.63.0 | MIT | Tooling / other targets |
| [@rollup/rollup-darwin-arm64](https://www.npmjs.com/package/@rollup/rollup-darwin-arm64/v/4.63.0) | 4.63.0 | MIT | Tooling / other targets |
| [@rollup/rollup-darwin-x64](https://www.npmjs.com/package/@rollup/rollup-darwin-x64/v/4.63.0) | 4.63.0 | MIT | Tooling / other targets |
| [@rollup/rollup-freebsd-arm64](https://www.npmjs.com/package/@rollup/rollup-freebsd-arm64/v/4.63.0) | 4.63.0 | MIT | Tooling / other targets |
| [@rollup/rollup-freebsd-x64](https://www.npmjs.com/package/@rollup/rollup-freebsd-x64/v/4.63.0) | 4.63.0 | MIT | Tooling / other targets |
| [@rollup/rollup-linux-arm-gnueabihf](https://www.npmjs.com/package/@rollup/rollup-linux-arm-gnueabihf/v/4.63.0) | 4.63.0 | MIT | Tooling / other targets |
| [@rollup/rollup-linux-arm-musleabihf](https://www.npmjs.com/package/@rollup/rollup-linux-arm-musleabihf/v/4.63.0) | 4.63.0 | MIT | Tooling / other targets |
| [@rollup/rollup-linux-arm64-gnu](https://www.npmjs.com/package/@rollup/rollup-linux-arm64-gnu/v/4.63.0) | 4.63.0 | MIT | Tooling / other targets |
| [@rollup/rollup-linux-arm64-musl](https://www.npmjs.com/package/@rollup/rollup-linux-arm64-musl/v/4.63.0) | 4.63.0 | MIT | Tooling / other targets |
| [@rollup/rollup-linux-loong64-gnu](https://www.npmjs.com/package/@rollup/rollup-linux-loong64-gnu/v/4.63.0) | 4.63.0 | MIT | Tooling / other targets |
| [@rollup/rollup-linux-loong64-musl](https://www.npmjs.com/package/@rollup/rollup-linux-loong64-musl/v/4.63.0) | 4.63.0 | MIT | Tooling / other targets |
| [@rollup/rollup-linux-ppc64-gnu](https://www.npmjs.com/package/@rollup/rollup-linux-ppc64-gnu/v/4.63.0) | 4.63.0 | MIT | Tooling / other targets |
| [@rollup/rollup-linux-ppc64-musl](https://www.npmjs.com/package/@rollup/rollup-linux-ppc64-musl/v/4.63.0) | 4.63.0 | MIT | Tooling / other targets |
| [@rollup/rollup-linux-riscv64-gnu](https://www.npmjs.com/package/@rollup/rollup-linux-riscv64-gnu/v/4.63.0) | 4.63.0 | MIT | Tooling / other targets |
| [@rollup/rollup-linux-riscv64-musl](https://www.npmjs.com/package/@rollup/rollup-linux-riscv64-musl/v/4.63.0) | 4.63.0 | MIT | Tooling / other targets |
| [@rollup/rollup-linux-s390x-gnu](https://www.npmjs.com/package/@rollup/rollup-linux-s390x-gnu/v/4.63.0) | 4.63.0 | MIT | Tooling / other targets |
| [@rollup/rollup-linux-x64-gnu](https://www.npmjs.com/package/@rollup/rollup-linux-x64-gnu/v/4.63.0) | 4.63.0 | MIT | Tooling / other targets |
| [@rollup/rollup-linux-x64-musl](https://www.npmjs.com/package/@rollup/rollup-linux-x64-musl/v/4.63.0) | 4.63.0 | MIT | Tooling / other targets |
| [@rollup/rollup-openbsd-x64](https://www.npmjs.com/package/@rollup/rollup-openbsd-x64/v/4.63.0) | 4.63.0 | MIT | Tooling / other targets |
| [@rollup/rollup-openharmony-arm64](https://www.npmjs.com/package/@rollup/rollup-openharmony-arm64/v/4.63.0) | 4.63.0 | MIT | Tooling / other targets |
| [@rollup/rollup-win32-arm64-msvc](https://www.npmjs.com/package/@rollup/rollup-win32-arm64-msvc/v/4.63.0) | 4.63.0 | MIT | Tooling / other targets |
| [@rollup/rollup-win32-ia32-msvc](https://www.npmjs.com/package/@rollup/rollup-win32-ia32-msvc/v/4.63.0) | 4.63.0 | MIT | Tooling / other targets |
| [@rollup/rollup-win32-x64-gnu](https://www.npmjs.com/package/@rollup/rollup-win32-x64-gnu/v/4.63.0) | 4.63.0 | MIT | Tooling / other targets |
| [@rollup/rollup-win32-x64-msvc](https://www.npmjs.com/package/@rollup/rollup-win32-x64-msvc/v/4.63.0) | 4.63.0 | MIT | Tooling / other targets |
| [@sindresorhus/is](https://www.npmjs.com/package/@sindresorhus/is/v/4.6.0) | 4.6.0 | MIT | Tooling / other targets |
| [@swc/helpers](https://www.npmjs.com/package/@swc/helpers/v/0.5.24) | 0.5.24 | Apache-2.0 | Tooling / other targets |
| [@szmarczak/http-timer](https://www.npmjs.com/package/@szmarczak/http-timer/v/4.0.6) | 4.0.6 | MIT | Tooling / other targets |
| [@tiptap/core](https://www.npmjs.com/package/@tiptap/core/v/3.30.5) | 3.30.5 | MIT | Web |
| [@tiptap/extension-blockquote](https://www.npmjs.com/package/@tiptap/extension-blockquote/v/3.30.5) | 3.30.5 | MIT | Web |
| [@tiptap/extension-bold](https://www.npmjs.com/package/@tiptap/extension-bold/v/3.30.5) | 3.30.5 | MIT | Web |
| [@tiptap/extension-bullet-list](https://www.npmjs.com/package/@tiptap/extension-bullet-list/v/3.30.5) | 3.30.5 | MIT | Tooling / other targets |
| [@tiptap/extension-code](https://www.npmjs.com/package/@tiptap/extension-code/v/3.30.5) | 3.30.5 | MIT | Web |
| [@tiptap/extension-code-block](https://www.npmjs.com/package/@tiptap/extension-code-block/v/3.30.5) | 3.30.5 | MIT | Web |
| [@tiptap/extension-collaboration](https://www.npmjs.com/package/@tiptap/extension-collaboration/v/3.30.5) | 3.30.5 | MIT | Web |
| [@tiptap/extension-collaboration-caret](https://www.npmjs.com/package/@tiptap/extension-collaboration-caret/v/3.30.5) | 3.30.5 | MIT | Web |
| [@tiptap/extension-document](https://www.npmjs.com/package/@tiptap/extension-document/v/3.30.5) | 3.30.5 | MIT | Web |
| [@tiptap/extension-dropcursor](https://www.npmjs.com/package/@tiptap/extension-dropcursor/v/3.30.5) | 3.30.5 | MIT | Tooling / other targets |
| [@tiptap/extension-gapcursor](https://www.npmjs.com/package/@tiptap/extension-gapcursor/v/3.30.5) | 3.30.5 | MIT | Tooling / other targets |
| [@tiptap/extension-hard-break](https://www.npmjs.com/package/@tiptap/extension-hard-break/v/3.30.5) | 3.30.5 | MIT | Web |
| [@tiptap/extension-heading](https://www.npmjs.com/package/@tiptap/extension-heading/v/3.30.5) | 3.30.5 | MIT | Web |
| [@tiptap/extension-horizontal-rule](https://www.npmjs.com/package/@tiptap/extension-horizontal-rule/v/3.30.5) | 3.30.5 | MIT | Web |
| [@tiptap/extension-italic](https://www.npmjs.com/package/@tiptap/extension-italic/v/3.30.5) | 3.30.5 | MIT | Web |
| [@tiptap/extension-link](https://www.npmjs.com/package/@tiptap/extension-link/v/3.30.5) | 3.30.5 | MIT | Web |
| [@tiptap/extension-list](https://www.npmjs.com/package/@tiptap/extension-list/v/3.30.5) | 3.30.5 | MIT | Web |
| [@tiptap/extension-list-item](https://www.npmjs.com/package/@tiptap/extension-list-item/v/3.30.5) | 3.30.5 | MIT | Tooling / other targets |
| [@tiptap/extension-list-keymap](https://www.npmjs.com/package/@tiptap/extension-list-keymap/v/3.30.5) | 3.30.5 | MIT | Tooling / other targets |
| [@tiptap/extension-ordered-list](https://www.npmjs.com/package/@tiptap/extension-ordered-list/v/3.30.5) | 3.30.5 | MIT | Tooling / other targets |
| [@tiptap/extension-paragraph](https://www.npmjs.com/package/@tiptap/extension-paragraph/v/3.30.5) | 3.30.5 | MIT | Web |
| [@tiptap/extension-placeholder](https://www.npmjs.com/package/@tiptap/extension-placeholder/v/3.30.5) | 3.30.5 | MIT | Web |
| [@tiptap/extension-strike](https://www.npmjs.com/package/@tiptap/extension-strike/v/3.30.5) | 3.30.5 | MIT | Web |
| [@tiptap/extension-subscript](https://www.npmjs.com/package/@tiptap/extension-subscript/v/3.30.5) | 3.30.5 | MIT | Web |
| [@tiptap/extension-superscript](https://www.npmjs.com/package/@tiptap/extension-superscript/v/3.30.5) | 3.30.5 | MIT | Web |
| [@tiptap/extension-table](https://www.npmjs.com/package/@tiptap/extension-table/v/3.30.5) | 3.30.5 | MIT | Web |
| [@tiptap/extension-text](https://www.npmjs.com/package/@tiptap/extension-text/v/3.30.5) | 3.30.5 | MIT | Web |
| [@tiptap/extension-text-style](https://www.npmjs.com/package/@tiptap/extension-text-style/v/3.30.5) | 3.30.5 | MIT | Web |
| [@tiptap/extension-underline](https://www.npmjs.com/package/@tiptap/extension-underline/v/3.30.5) | 3.30.5 | MIT | Web |
| [@tiptap/extension-unique-id](https://www.npmjs.com/package/@tiptap/extension-unique-id/v/3.30.5) | 3.30.5 | MIT | Web |
| [@tiptap/extensions](https://www.npmjs.com/package/@tiptap/extensions/v/3.30.5) | 3.30.5 | MIT | Web |
| [@tiptap/pm](https://www.npmjs.com/package/@tiptap/pm/v/3.30.5) | 3.30.5 | MIT | Tooling / other targets |
| [@tiptap/starter-kit](https://www.npmjs.com/package/@tiptap/starter-kit/v/3.30.5) | 3.30.5 | MIT | Web |
| [@tiptap/y-tiptap](https://www.npmjs.com/package/@tiptap/y-tiptap/v/3.3.1) | 3.3.1 | MIT | Web |
| [@trickfilm400/rollup-plugin-off-main-thread](https://www.npmjs.com/package/@trickfilm400/rollup-plugin-off-main-thread/v/3.0.0-pre1) | 3.0.0-pre1 | Apache-2.0 | Tooling / other targets |
| [@types/cacheable-request](https://www.npmjs.com/package/@types/cacheable-request/v/6.0.3) | 6.0.3 | MIT | Tooling / other targets |
| [@types/command-line-args](https://www.npmjs.com/package/@types/command-line-args/v/5.2.3) | 5.2.3 | MIT | Tooling / other targets |
| [@types/command-line-usage](https://www.npmjs.com/package/@types/command-line-usage/v/5.0.4) | 5.0.4 | MIT | Tooling / other targets |
| [@types/debug](https://www.npmjs.com/package/@types/debug/v/4.1.13) | 4.1.13 | MIT | Tooling / other targets |
| [@types/estree](https://www.npmjs.com/package/@types/estree/v/1.0.9) | 1.0.9 | MIT | Tooling / other targets |
| [@types/fs-extra](https://www.npmjs.com/package/@types/fs-extra/v/9.0.13) | 9.0.13 | MIT | Tooling / other targets |
| [@types/http-cache-semantics](https://www.npmjs.com/package/@types/http-cache-semantics/v/4.2.0) | 4.2.0 | MIT | Tooling / other targets |
| [@types/keyv](https://www.npmjs.com/package/@types/keyv/v/3.1.4) | 3.1.4 | MIT | Tooling / other targets |
| [@types/ms](https://www.npmjs.com/package/@types/ms/v/2.1.0) | 2.1.0 | MIT | Tooling / other targets |
| [@types/node](https://www.npmjs.com/package/@types/node/v/20.19.43) | 20.19.43 | MIT | Tooling / other targets |
| [@types/node](https://www.npmjs.com/package/@types/node/v/24.19.4) | 24.19.4 | MIT | Tooling / other targets |
| [@types/resolve](https://www.npmjs.com/package/@types/resolve/v/1.20.2) | 1.20.2 | MIT | Tooling / other targets |
| [@types/responselike](https://www.npmjs.com/package/@types/responselike/v/1.0.3) | 1.0.3 | MIT | Tooling / other targets |
| [@types/trusted-types](https://www.npmjs.com/package/@types/trusted-types/v/2.0.7) | 2.0.7 | MIT | Tooling / other targets |
| [@xmldom/xmldom](https://www.npmjs.com/package/@xmldom/xmldom/v/0.8.15) | 0.8.15 | MIT | Web |
| [abbrev](https://www.npmjs.com/package/abbrev/v/4.0.0) | 4.0.0 | ISC | Tooling / other targets |
| [acorn](https://www.npmjs.com/package/acorn/v/8.19.0) | 8.19.0 | MIT | Tooling / other targets |
| [adaptive-timeout](https://www.npmjs.com/package/adaptive-timeout/v/1.0.1) | 1.0.1 | Apache-2.0 | Desktop |
| [agent-base](https://www.npmjs.com/package/agent-base/v/7.1.4) | 7.1.4 | MIT | Tooling / other targets |
| [ajv](https://www.npmjs.com/package/ajv/v/8.20.0) | 8.20.0 | MIT | Tooling / other targets |
| [ansi-regex](https://www.npmjs.com/package/ansi-regex/v/5.0.1) | 5.0.1 | MIT | Tooling / other targets |
| [ansi-styles](https://www.npmjs.com/package/ansi-styles/v/4.3.0) | 4.3.0 | MIT | Tooling / other targets |
| [apache-arrow](https://www.npmjs.com/package/apache-arrow/v/17.0.0) | 17.0.0 | Apache-2.0 | Web |
| [app-builder-lib](https://www.npmjs.com/package/app-builder-lib/v/26.18.0) | 26.18.0 | MIT | Tooling / other targets |
| [argparse](https://www.npmjs.com/package/argparse/v/1.0.10) | 1.0.10 | MIT | Tooling / other targets |
| [argparse](https://www.npmjs.com/package/argparse/v/2.0.1) | 2.0.1 | Python-2.0 | Desktop |
| [array-back](https://www.npmjs.com/package/array-back/v/3.1.0) | 3.1.0 | MIT | Tooling / other targets |
| [array-back](https://www.npmjs.com/package/array-back/v/6.2.3) | 6.2.3 | MIT | Tooling / other targets |
| [array-buffer-byte-length](https://www.npmjs.com/package/array-buffer-byte-length/v/1.0.2) | 1.0.2 | MIT | Tooling / other targets |
| [array-union](https://www.npmjs.com/package/array-union/v/2.1.0) | 2.1.0 | MIT | Tooling / other targets |
| [arraybuffer.prototype.slice](https://www.npmjs.com/package/arraybuffer.prototype.slice/v/1.0.4) | 1.0.4 | MIT | Tooling / other targets |
| [asn1js](https://www.npmjs.com/package/asn1js/v/3.1.0) | 3.1.0 | BSD-3-Clause | Tooling / other targets |
| [astral-regex](https://www.npmjs.com/package/astral-regex/v/2.0.0) | 2.0.0 | MIT | Tooling / other targets |
| [async](https://www.npmjs.com/package/async/v/3.2.6) | 3.2.6 | MIT | Tooling / other targets |
| [async-exit-hook](https://www.npmjs.com/package/async-exit-hook/v/2.0.1) | 2.0.1 | MIT | Tooling / other targets |
| [async-function](https://www.npmjs.com/package/async-function/v/1.0.0) | 1.0.0 | MIT | Tooling / other targets |
| [asynckit](https://www.npmjs.com/package/asynckit/v/0.4.0) | 0.4.0 | MIT | Tooling / other targets |
| [at-least-node](https://www.npmjs.com/package/at-least-node/v/1.0.0) | 1.0.0 | ISC | Tooling / other targets |
| [autobase](https://www.npmjs.com/package/autobase/v/7.28.2) | 7.28.2 | Apache-2.0 | Desktop |
| [available-typed-arrays](https://www.npmjs.com/package/available-typed-arrays/v/1.0.7) | 1.0.7 | MIT | Tooling / other targets |
| [aws4](https://www.npmjs.com/package/aws4/v/1.13.2) | 1.13.2 | MIT | Tooling / other targets |
| [b4a](https://www.npmjs.com/package/b4a/v/1.9.0) | 1.9.0 | Apache-2.0 | Desktop |
| [babel-plugin-polyfill-corejs2](https://www.npmjs.com/package/babel-plugin-polyfill-corejs2/v/0.4.17) | 0.4.17 | MIT | Tooling / other targets |
| [babel-plugin-polyfill-corejs3](https://www.npmjs.com/package/babel-plugin-polyfill-corejs3/v/0.14.2) | 0.14.2 | MIT | Tooling / other targets |
| [babel-plugin-polyfill-regenerator](https://www.npmjs.com/package/babel-plugin-polyfill-regenerator/v/0.6.8) | 0.6.8 | MIT | Tooling / other targets |
| [balanced-match](https://www.npmjs.com/package/balanced-match/v/1.0.2) | 1.0.2 | MIT | Tooling / other targets |
| [balanced-match](https://www.npmjs.com/package/balanced-match/v/2.0.0) | 2.0.0 | MIT | Tooling / other targets |
| [balanced-match](https://www.npmjs.com/package/balanced-match/v/4.0.4) | 4.0.4 | MIT | Tooling / other targets |
| [bare-addon-resolve](https://www.npmjs.com/package/bare-addon-resolve/v/1.12.0) | 1.12.0 | Apache-2.0 | Desktop |
| [bare-ansi-escapes](https://www.npmjs.com/package/bare-ansi-escapes/v/2.2.4) | 2.2.4 | Apache-2.0 | Desktop |
| [bare-assert](https://www.npmjs.com/package/bare-assert/v/1.3.0) | 1.3.0 | Apache-2.0 | Desktop |
| [bare-buffer](https://www.npmjs.com/package/bare-buffer/v/3.7.3) | 3.7.3 | Apache-2.0 | Desktop |
| [bare-events](https://www.npmjs.com/package/bare-events/v/2.9.2) | 2.9.2 | Apache-2.0 | Desktop |
| [bare-fs](https://www.npmjs.com/package/bare-fs/v/4.8.7) | 4.8.7 | Apache-2.0 | Desktop |
| [bare-host-parser](https://www.npmjs.com/package/bare-host-parser/v/1.0.0) | 1.0.0 | Apache-2.0 | Desktop |
| [bare-inspect](https://www.npmjs.com/package/bare-inspect/v/3.1.11) | 3.1.11 | Apache-2.0 | Desktop |
| [bare-module-resolve](https://www.npmjs.com/package/bare-module-resolve/v/1.12.6) | 1.12.6 | Apache-2.0 | Desktop |
| [bare-path](https://www.npmjs.com/package/bare-path/v/3.1.3) | 3.1.3 | Apache-2.0 | Desktop |
| [bare-semver](https://www.npmjs.com/package/bare-semver/v/1.1.0) | 1.1.0 | Apache-2.0 | Desktop |
| [bare-stream](https://www.npmjs.com/package/bare-stream/v/2.13.4) | 2.13.4 | Apache-2.0 | Desktop |
| [bare-type](https://www.npmjs.com/package/bare-type/v/1.6.0) | 1.6.0 | Apache-2.0 | Desktop |
| [bare-url](https://www.npmjs.com/package/bare-url/v/2.5.8) | 2.5.8 | Apache-2.0 | Desktop |
| [base64-js](https://www.npmjs.com/package/base64-js/v/1.5.1) | 1.5.1 | MIT | Web |
| [baseline-browser-mapping](https://www.npmjs.com/package/baseline-browser-mapping/v/2.11.38) | 2.11.38 | Apache-2.0 | Tooling / other targets |
| [big-sparse-array](https://www.npmjs.com/package/big-sparse-array/v/1.0.3) | 1.0.3 | MIT | Desktop |
| [binary-stream-equals](https://www.npmjs.com/package/binary-stream-equals/v/1.0.0) | 1.0.0 | MIT | Desktop |
| [bits-to-bytes](https://www.npmjs.com/package/bits-to-bytes/v/1.3.0) | 1.3.0 | ISC | Desktop |
| [blind-relay](https://www.npmjs.com/package/blind-relay/v/1.6.1) | 1.6.1 | Apache-2.0 | Desktop |
| [bluebird](https://www.npmjs.com/package/bluebird/v/3.4.7) | 3.4.7 | MIT | Web |
| [bluebird](https://www.npmjs.com/package/bluebird/v/3.7.2) | 3.7.2 | MIT | Tooling / other targets |
| [bogon](https://www.npmjs.com/package/bogon/v/1.3.0) | 1.3.0 | MIT | Desktop |
| [boolean](https://www.npmjs.com/package/boolean/v/3.2.0) | 3.2.0 | MIT | Tooling / other targets |
| [brace-expansion](https://www.npmjs.com/package/brace-expansion/v/1.1.22) | 1.1.22 | MIT | Tooling / other targets |
| [brace-expansion](https://www.npmjs.com/package/brace-expansion/v/2.1.8) | 2.1.8 | MIT | Tooling / other targets |
| [brace-expansion](https://www.npmjs.com/package/brace-expansion/v/5.0.13) | 5.0.13 | MIT | Tooling / other targets |
| [braces](https://www.npmjs.com/package/braces/v/3.0.3) | 3.0.3 | MIT | Tooling / other targets |
| [browserslist](https://www.npmjs.com/package/browserslist/v/4.29.6) | 4.29.6 | MIT | Tooling / other targets |
| [buffer-from](https://www.npmjs.com/package/buffer-from/v/1.1.2) | 1.1.2 | MIT | Tooling / other targets |
| [builder-util](https://www.npmjs.com/package/builder-util/v/26.16.0) | 26.16.0 | MIT | Tooling / other targets |
| [builder-util-runtime](https://www.npmjs.com/package/builder-util-runtime/v/9.7.0) | 9.7.0 | MIT | Desktop |
| [bytestreamjs](https://www.npmjs.com/package/bytestreamjs/v/2.0.1) | 2.0.1 | BSD-3-Clause | Tooling / other targets |
| [cacheable](https://www.npmjs.com/package/cacheable/v/2.5.0) | 2.5.0 | MIT | Tooling / other targets |
| [cacheable-lookup](https://www.npmjs.com/package/cacheable-lookup/v/5.0.4) | 5.0.4 | MIT | Tooling / other targets |
| [cacheable-request](https://www.npmjs.com/package/cacheable-request/v/7.0.4) | 7.0.4 | MIT | Tooling / other targets |
| [call-bind](https://www.npmjs.com/package/call-bind/v/1.0.9) | 1.0.9 | MIT | Tooling / other targets |
| [call-bind-apply-helpers](https://www.npmjs.com/package/call-bind-apply-helpers/v/1.0.2) | 1.0.2 | MIT | Tooling / other targets |
| [call-bound](https://www.npmjs.com/package/call-bound/v/1.0.4) | 1.0.4 | MIT | Tooling / other targets |
| [callsites](https://www.npmjs.com/package/callsites/v/3.1.0) | 3.1.0 | MIT | Tooling / other targets |
| [caniuse-lite](https://www.npmjs.com/package/caniuse-lite/v/1.0.30001826) | 1.0.30001826 | CC-BY-4.0 | Tooling / other targets |
| [chalk](https://www.npmjs.com/package/chalk/v/4.1.2) | 4.1.2 | MIT | Tooling / other targets |
| [chalk-template](https://www.npmjs.com/package/chalk-template/v/0.4.0) | 0.4.0 | MIT | Tooling / other targets |
| [chownr](https://www.npmjs.com/package/chownr/v/3.0.0) | 3.0.0 | BlueOak-1.0.0 | Tooling / other targets |
| [chromium-pickle-js](https://www.npmjs.com/package/chromium-pickle-js/v/0.2.0) | 0.2.0 | MIT | Tooling / other targets |
| [ci-info](https://www.npmjs.com/package/ci-info/v/4.3.1) | 4.3.1 | MIT | Tooling / other targets |
| [ci-info](https://www.npmjs.com/package/ci-info/v/4.5.0) | 4.5.0 | MIT | Tooling / other targets |
| [cliui](https://www.npmjs.com/package/cliui/v/8.0.1) | 8.0.1 | ISC | Tooling / other targets |
| [clone-response](https://www.npmjs.com/package/clone-response/v/1.0.3) | 1.0.3 | MIT | Tooling / other targets |
| [codecs](https://www.npmjs.com/package/codecs/v/3.1.0) | 3.1.0 | MIT | Desktop |
| [color-convert](https://www.npmjs.com/package/color-convert/v/2.0.1) | 2.0.1 | MIT | Tooling / other targets |
| [color-name](https://www.npmjs.com/package/color-name/v/1.1.4) | 1.1.4 | MIT | Tooling / other targets |
| [colord](https://www.npmjs.com/package/colord/v/2.13.0) | 2.13.0 | MIT | Tooling / other targets |
| [combined-stream](https://www.npmjs.com/package/combined-stream/v/1.0.8) | 1.0.8 | MIT | Tooling / other targets |
| [command-line-args](https://www.npmjs.com/package/command-line-args/v/5.2.1) | 5.2.1 | MIT | Tooling / other targets |
| [command-line-usage](https://www.npmjs.com/package/command-line-usage/v/7.0.4) | 7.0.4 | MIT | Tooling / other targets |
| [commander](https://www.npmjs.com/package/commander/v/2.20.3) | 2.20.3 | MIT | Tooling / other targets |
| [commander](https://www.npmjs.com/package/commander/v/5.1.0) | 5.1.0 | MIT | Tooling / other targets |
| [commander](https://www.npmjs.com/package/commander/v/9.5.0) | 9.5.0 | MIT | Tooling / other targets |
| [common-tags](https://www.npmjs.com/package/common-tags/v/1.8.2) | 1.8.2 | MIT | Tooling / other targets |
| [compact-encoding](https://www.npmjs.com/package/compact-encoding/v/3.7.1) | 3.7.1 | Apache-2.0 | Desktop |
| [compact-encoding-bitfield](https://www.npmjs.com/package/compact-encoding-bitfield/v/1.1.0) | 1.1.0 | Apache-2.0 | Desktop |
| [compact-encoding-net](https://www.npmjs.com/package/compact-encoding-net/v/1.3.0) | 1.3.0 | Apache-2.0 | Desktop |
| [compare-version](https://www.npmjs.com/package/compare-version/v/0.1.2) | 0.1.2 | MIT | Tooling / other targets |
| [concat-map](https://www.npmjs.com/package/concat-map/v/0.0.1) | 0.0.1 | MIT | Tooling / other targets |
| [convert-source-map](https://www.npmjs.com/package/convert-source-map/v/2.0.0) | 2.0.0 | MIT | Tooling / other targets |
| [core-coupler](https://www.npmjs.com/package/core-coupler/v/2.0.0) | 2.0.0 | Apache-2.0 | Desktop |
| [core-js-compat](https://www.npmjs.com/package/core-js-compat/v/3.51.0) | 3.51.0 | MIT | Tooling / other targets |
| [core-util-is](https://www.npmjs.com/package/core-util-is/v/1.0.3) | 1.0.3 | MIT | Tooling / other targets |
| [corestore](https://www.npmjs.com/package/corestore/v/7.16.1) | 7.16.1 | MIT | Desktop |
| [cosmiconfig](https://www.npmjs.com/package/cosmiconfig/v/9.0.2) | 9.0.2 | MIT | Tooling / other targets |
| [cross-dirname](https://www.npmjs.com/package/cross-dirname/v/0.1.0) | 0.1.0 | MIT | Tooling / other targets |
| [cross-spawn](https://www.npmjs.com/package/cross-spawn/v/7.0.6) | 7.0.6 | MIT | Tooling / other targets |
| [crypto-random-string](https://www.npmjs.com/package/crypto-random-string/v/2.0.0) | 2.0.0 | MIT | Tooling / other targets |
| [css-functions-list](https://www.npmjs.com/package/css-functions-list/v/3.3.3) | 3.3.3 | MIT | Tooling / other targets |
| [css-tree](https://www.npmjs.com/package/css-tree/v/3.2.1) | 3.2.1 | MIT | Tooling / other targets |
| [data-view-buffer](https://www.npmjs.com/package/data-view-buffer/v/1.0.2) | 1.0.2 | MIT | Tooling / other targets |
| [data-view-byte-length](https://www.npmjs.com/package/data-view-byte-length/v/1.0.2) | 1.0.2 | MIT | Tooling / other targets |
| [data-view-byte-offset](https://www.npmjs.com/package/data-view-byte-offset/v/1.0.1) | 1.0.1 | MIT | Tooling / other targets |
| [debounceify](https://www.npmjs.com/package/debounceify/v/1.1.0) | 1.1.0 | MIT | Desktop |
| [debug](https://www.npmjs.com/package/debug/v/4.4.3) | 4.4.3 | MIT | Desktop |
| [decompress-response](https://www.npmjs.com/package/decompress-response/v/6.0.0) | 6.0.0 | MIT | Tooling / other targets |
| [deepmerge](https://www.npmjs.com/package/deepmerge/v/4.3.1) | 4.3.1 | MIT | Tooling / other targets |
| [defer-to-connect](https://www.npmjs.com/package/defer-to-connect/v/2.0.1) | 2.0.1 | MIT | Tooling / other targets |
| [define-data-property](https://www.npmjs.com/package/define-data-property/v/1.1.4) | 1.1.4 | MIT | Tooling / other targets |
| [define-properties](https://www.npmjs.com/package/define-properties/v/1.2.1) | 1.2.1 | MIT | Tooling / other targets |
| [delayed-stream](https://www.npmjs.com/package/delayed-stream/v/1.0.0) | 1.0.0 | MIT | Tooling / other targets |
| [detect-node](https://www.npmjs.com/package/detect-node/v/2.1.0) | 2.1.0 | MIT | Tooling / other targets |
| [device-file](https://www.npmjs.com/package/device-file/v/2.3.1) | 2.3.1 | Apache-2.0 | Desktop |
| [dht-rpc](https://www.npmjs.com/package/dht-rpc/v/6.29.0) | 6.29.0 | MIT | Desktop |
| [dingbat-to-unicode](https://www.npmjs.com/package/dingbat-to-unicode/v/1.0.1) | 1.0.1 | BSD-2-Clause | Web |
| [dir-compare](https://www.npmjs.com/package/dir-compare/v/4.2.0) | 4.2.0 | MIT | Tooling / other targets |
| [dir-glob](https://www.npmjs.com/package/dir-glob/v/3.0.1) | 3.0.1 | MIT | Tooling / other targets |
| [dmg-builder](https://www.npmjs.com/package/dmg-builder/v/26.18.0) | 26.18.0 | MIT | Tooling / other targets |
| [dotenv](https://www.npmjs.com/package/dotenv/v/16.6.1) | 16.6.1 | BSD-2-Clause | Tooling / other targets |
| [dotenv-expand](https://www.npmjs.com/package/dotenv-expand/v/11.0.7) | 11.0.7 | BSD-2-Clause | Tooling / other targets |
| [duck](https://www.npmjs.com/package/duck/v/0.1.12) | 0.1.12 | BSD | Tooling / other targets |
| [dunder-proto](https://www.npmjs.com/package/dunder-proto/v/1.0.1) | 1.0.1 | MIT | Tooling / other targets |
| [duplexer2](https://www.npmjs.com/package/duplexer2/v/0.1.4) | 0.1.4 | BSD-3-Clause | Tooling / other targets |
| [echarts](https://www.npmjs.com/package/echarts/v/6.1.0) | 6.1.0 | Apache-2.0 | Web |
| [ejs](https://www.npmjs.com/package/ejs/v/3.1.10) | 3.1.10 | Apache-2.0 | Tooling / other targets |
| [electron](https://www.npmjs.com/package/electron/v/45.4.1) | 45.4.1 | MIT | Electron shell |
| [electron-builder](https://www.npmjs.com/package/electron-builder/v/26.18.0) | 26.18.0 | MIT | Tooling / other targets |
| [electron-builder-squirrel-windows](https://www.npmjs.com/package/electron-builder-squirrel-windows/v/26.18.0) | 26.18.0 | MIT | Tooling / other targets |
| [electron-publish](https://www.npmjs.com/package/electron-publish/v/26.18.0) | 26.18.0 | MIT | Tooling / other targets |
| [electron-to-chromium](https://www.npmjs.com/package/electron-to-chromium/v/1.5.487) | 1.5.487 | ISC | Tooling / other targets |
| [electron-updater](https://www.npmjs.com/package/electron-updater/v/6.8.11) | 6.8.11 | MIT | Desktop |
| [electron-winstaller](https://www.npmjs.com/package/electron-winstaller/v/5.4.0) | 5.4.0 | MIT | Tooling / other targets |
| [emoji-regex](https://www.npmjs.com/package/emoji-regex/v/8.0.0) | 8.0.0 | MIT | Tooling / other targets |
| [encryption-encoding](https://www.npmjs.com/package/encryption-encoding/v/1.0.3) | 1.0.3 | Apache-2.0 | Desktop |
| [end-of-stream](https://www.npmjs.com/package/end-of-stream/v/1.4.5) | 1.4.5 | MIT | Tooling / other targets |
| [env-paths](https://www.npmjs.com/package/env-paths/v/2.2.1) | 2.2.1 | MIT | Tooling / other targets |
| [env-paths](https://www.npmjs.com/package/env-paths/v/3.0.0) | 3.0.0 | MIT | Tooling / other targets |
| [err-code](https://www.npmjs.com/package/err-code/v/2.0.3) | 2.0.3 | MIT | Tooling / other targets |
| [error-ex](https://www.npmjs.com/package/error-ex/v/1.3.4) | 1.3.4 | MIT | Tooling / other targets |
| [es-abstract](https://www.npmjs.com/package/es-abstract/v/1.24.2) | 1.24.2 | MIT | Tooling / other targets |
| [es-abstract-get](https://www.npmjs.com/package/es-abstract-get/v/1.0.0) | 1.0.0 | MIT | Tooling / other targets |
| [es-define-property](https://www.npmjs.com/package/es-define-property/v/1.0.1) | 1.0.1 | MIT | Tooling / other targets |
| [es-errors](https://www.npmjs.com/package/es-errors/v/1.3.0) | 1.3.0 | MIT | Tooling / other targets |
| [es-object-atoms](https://www.npmjs.com/package/es-object-atoms/v/1.1.2) | 1.1.2 | MIT | Tooling / other targets |
| [es-set-tostringtag](https://www.npmjs.com/package/es-set-tostringtag/v/2.1.0) | 2.1.0 | MIT | Tooling / other targets |
| [es-to-primitive](https://www.npmjs.com/package/es-to-primitive/v/1.3.4) | 1.3.4 | MIT | Tooling / other targets |
| [es6-error](https://www.npmjs.com/package/es6-error/v/4.1.1) | 4.1.1 | MIT | Tooling / other targets |
| [esbuild](https://www.npmjs.com/package/esbuild/v/0.21.5) | 0.21.5 | MIT | Tooling / other targets |
| [escalade](https://www.npmjs.com/package/escalade/v/3.2.0) | 3.2.0 | MIT | Tooling / other targets |
| [escape-string-regexp](https://www.npmjs.com/package/escape-string-regexp/v/4.0.0) | 4.0.0 | MIT | Tooling / other targets |
| [estree-walker](https://www.npmjs.com/package/estree-walker/v/2.0.2) | 2.0.2 | MIT | Tooling / other targets |
| [esutils](https://www.npmjs.com/package/esutils/v/2.0.3) | 2.0.3 | BSD-2-Clause | Tooling / other targets |
| [eta](https://www.npmjs.com/package/eta/v/4.6.0) | 4.6.0 | MIT | Tooling / other targets |
| [events-universal](https://www.npmjs.com/package/events-universal/v/1.0.1) | 1.0.1 | Apache-2.0 | Desktop |
| [exponential-backoff](https://www.npmjs.com/package/exponential-backoff/v/3.1.3) | 3.1.3 | Apache-2.0 | Tooling / other targets |
| [fast-deep-equal](https://www.npmjs.com/package/fast-deep-equal/v/3.1.3) | 3.1.3 | MIT | Tooling / other targets |
| [fast-fifo](https://www.npmjs.com/package/fast-fifo/v/1.3.2) | 1.3.2 | MIT | Desktop |
| [fast-glob](https://www.npmjs.com/package/fast-glob/v/3.3.3) | 3.3.3 | MIT | Tooling / other targets |
| [fast-json-stable-stringify](https://www.npmjs.com/package/fast-json-stable-stringify/v/2.1.0) | 2.1.0 | MIT | Tooling / other targets |
| [fast-uri](https://www.npmjs.com/package/fast-uri/v/3.1.9) | 3.1.9 | BSD-3-Clause | Tooling / other targets |
| [fastest-levenshtein](https://www.npmjs.com/package/fastest-levenshtein/v/1.0.16) | 1.0.16 | MIT | Tooling / other targets |
| [fastq](https://www.npmjs.com/package/fastq/v/1.20.3) | 1.20.3 | ISC | Tooling / other targets |
| [fd-lock](https://www.npmjs.com/package/fd-lock/v/2.2.0) | 2.2.0 | Apache-2.0 | Desktop |
| [fdir](https://www.npmjs.com/package/fdir/v/6.5.0) | 6.5.0 | MIT | Tooling / other targets |
| [file-entry-cache](https://www.npmjs.com/package/file-entry-cache/v/11.1.5) | 11.1.5 | MIT | Tooling / other targets |
| [filelist](https://www.npmjs.com/package/filelist/v/1.0.6) | 1.0.6 | Apache-2.0 | Tooling / other targets |
| [fill-range](https://www.npmjs.com/package/fill-range/v/7.1.1) | 7.1.1 | MIT | Tooling / other targets |
| [find-replace](https://www.npmjs.com/package/find-replace/v/3.0.0) | 3.0.0 | MIT | Tooling / other targets |
| [flat-cache](https://www.npmjs.com/package/flat-cache/v/6.1.23) | 6.1.23 | MIT | Tooling / other targets |
| [flat-tree](https://www.npmjs.com/package/flat-tree/v/1.13.0) | 1.13.0 | MIT | Desktop |
| [flatbuffers](https://www.npmjs.com/package/flatbuffers/v/24.12.23) | 24.12.23 | Apache-2.0 | Web |
| [flatted](https://www.npmjs.com/package/flatted/v/3.4.4) | 3.4.4 | ISC | Tooling / other targets |
| [for-each](https://www.npmjs.com/package/for-each/v/0.3.5) | 0.3.5 | MIT | Tooling / other targets |
| [foreground-child](https://www.npmjs.com/package/foreground-child/v/3.3.1) | 3.3.1 | ISC | Tooling / other targets |
| [form-data](https://www.npmjs.com/package/form-data/v/4.0.6) | 4.0.6 | MIT | Tooling / other targets |
| [fs-extra](https://www.npmjs.com/package/fs-extra/v/10.1.0) | 10.1.0 | MIT | Desktop |
| [fs-extra](https://www.npmjs.com/package/fs-extra/v/11.3.1) | 11.3.1 | MIT | Tooling / other targets |
| [fs-extra](https://www.npmjs.com/package/fs-extra/v/11.4.1) | 11.4.1 | MIT | Tooling / other targets |
| [fs-extra](https://www.npmjs.com/package/fs-extra/v/7.0.1) | 7.0.1 | MIT | Tooling / other targets |
| [fs-extra](https://www.npmjs.com/package/fs-extra/v/8.1.0) | 8.1.0 | MIT | Tooling / other targets |
| [fs-extra](https://www.npmjs.com/package/fs-extra/v/9.1.0) | 9.1.0 | MIT | Tooling / other targets |
| [fs-native-extensions](https://www.npmjs.com/package/fs-native-extensions/v/1.5.5) | 1.5.5 | Apache-2.0 | Desktop |
| [fs.realpath](https://www.npmjs.com/package/fs.realpath/v/1.0.0) | 1.0.0 | ISC | Tooling / other targets |
| [fsevents](https://www.npmjs.com/package/fsevents/v/2.3.3) | 2.3.3 | MIT | Tooling / other targets |
| [function-bind](https://www.npmjs.com/package/function-bind/v/1.1.2) | 1.1.2 | MIT | Tooling / other targets |
| [function.prototype.name](https://www.npmjs.com/package/function.prototype.name/v/1.2.0) | 1.2.0 | MIT | Tooling / other targets |
| [functions-have-names](https://www.npmjs.com/package/functions-have-names/v/1.2.3) | 1.2.3 | MIT | Tooling / other targets |
| [generate-object-property](https://www.npmjs.com/package/generate-object-property/v/2.0.0) | 2.0.0 | MIT | Desktop |
| [generate-string](https://www.npmjs.com/package/generate-string/v/1.0.1) | 1.0.1 | MIT | Desktop |
| [generator-function](https://www.npmjs.com/package/generator-function/v/2.0.1) | 2.0.1 | MIT | Tooling / other targets |
| [gensync](https://www.npmjs.com/package/gensync/v/1.0.0-beta.2) | 1.0.0-beta.2 | MIT | Tooling / other targets |
| [get-caller-file](https://www.npmjs.com/package/get-caller-file/v/2.0.5) | 2.0.5 | ISC | Tooling / other targets |
| [get-intrinsic](https://www.npmjs.com/package/get-intrinsic/v/1.3.0) | 1.3.0 | MIT | Tooling / other targets |
| [get-own-enumerable-property-symbols](https://www.npmjs.com/package/get-own-enumerable-property-symbols/v/3.0.2) | 3.0.2 | ISC | Tooling / other targets |
| [get-proto](https://www.npmjs.com/package/get-proto/v/1.0.1) | 1.0.1 | MIT | Tooling / other targets |
| [get-stream](https://www.npmjs.com/package/get-stream/v/5.2.0) | 5.2.0 | MIT | Tooling / other targets |
| [get-symbol-description](https://www.npmjs.com/package/get-symbol-description/v/1.1.0) | 1.1.0 | MIT | Tooling / other targets |
| [glob](https://www.npmjs.com/package/glob/v/11.1.0) | 11.1.0 | BlueOak-1.0.0 | Tooling / other targets |
| [glob](https://www.npmjs.com/package/glob/v/7.2.3) | 7.2.3 | ISC | Tooling / other targets |
| [glob-parent](https://www.npmjs.com/package/glob-parent/v/5.1.2) | 5.1.2 | ISC | Tooling / other targets |
| [global-agent](https://www.npmjs.com/package/global-agent/v/3.0.0) | 3.0.0 | BSD-3-Clause | Tooling / other targets |
| [global-modules](https://www.npmjs.com/package/global-modules/v/2.0.0) | 2.0.0 | MIT | Tooling / other targets |
| [global-prefix](https://www.npmjs.com/package/global-prefix/v/3.0.0) | 3.0.0 | MIT | Tooling / other targets |
| [globalthis](https://www.npmjs.com/package/globalthis/v/1.0.4) | 1.0.4 | MIT | Tooling / other targets |
| [globby](https://www.npmjs.com/package/globby/v/11.1.0) | 11.1.0 | MIT | Tooling / other targets |
| [globjoin](https://www.npmjs.com/package/globjoin/v/0.1.4) | 0.1.4 | MIT | Tooling / other targets |
| [gopd](https://www.npmjs.com/package/gopd/v/1.2.0) | 1.2.0 | MIT | Tooling / other targets |
| [got](https://www.npmjs.com/package/got/v/11.8.6) | 11.8.6 | MIT | Tooling / other targets |
| [graceful-fs](https://www.npmjs.com/package/graceful-fs/v/4.2.12) | 4.2.12 | BlueOak-1.0.0 | Desktop |
| [has-bigints](https://www.npmjs.com/package/has-bigints/v/1.1.0) | 1.1.0 | MIT | Tooling / other targets |
| [has-flag](https://www.npmjs.com/package/has-flag/v/4.0.0) | 4.0.0 | MIT | Tooling / other targets |
| [has-property-descriptors](https://www.npmjs.com/package/has-property-descriptors/v/1.0.2) | 1.0.2 | MIT | Tooling / other targets |
| [has-proto](https://www.npmjs.com/package/has-proto/v/1.2.0) | 1.2.0 | MIT | Tooling / other targets |
| [has-symbols](https://www.npmjs.com/package/has-symbols/v/1.1.0) | 1.1.0 | MIT | Tooling / other targets |
| [has-tostringtag](https://www.npmjs.com/package/has-tostringtag/v/1.0.2) | 1.0.2 | MIT | Tooling / other targets |
| [hashery](https://www.npmjs.com/package/hashery/v/1.5.1) | 1.5.1 | MIT | Tooling / other targets |
| [hasown](https://www.npmjs.com/package/hasown/v/2.0.4) | 2.0.4 | MIT | Tooling / other targets |
| [hookified](https://www.npmjs.com/package/hookified/v/1.15.1) | 1.15.1 | MIT | Tooling / other targets |
| [hookified](https://www.npmjs.com/package/hookified/v/2.2.0) | 2.2.0 | MIT | Tooling / other targets |
| [hosted-git-info](https://www.npmjs.com/package/hosted-git-info/v/4.1.0) | 4.1.0 | ISC | Tooling / other targets |
| [html-tags](https://www.npmjs.com/package/html-tags/v/3.3.1) | 3.3.1 | MIT | Tooling / other targets |
| [http-cache-semantics](https://www.npmjs.com/package/http-cache-semantics/v/4.3.0) | 4.3.0 | BSD-2-Clause | Tooling / other targets |
| [http-proxy-agent](https://www.npmjs.com/package/http-proxy-agent/v/7.0.2) | 7.0.2 | MIT | Tooling / other targets |
| [http2-wrapper](https://www.npmjs.com/package/http2-wrapper/v/1.0.3) | 1.0.3 | MIT | Tooling / other targets |
| [https-proxy-agent](https://www.npmjs.com/package/https-proxy-agent/v/7.0.6) | 7.0.6 | MIT | Tooling / other targets |
| [hyperbee](https://www.npmjs.com/package/hyperbee/v/2.27.3) | 2.27.3 | MIT | Desktop |
| [hyperblobs](https://www.npmjs.com/package/hyperblobs/v/2.13.0) | 2.13.0 | Apache-2.0 | Desktop |
| [hypercore](https://www.npmjs.com/package/hypercore/v/11.40.5) | 11.40.5 | MIT | Desktop |
| [hypercore-crypto](https://www.npmjs.com/package/hypercore-crypto/v/3.7.0) | 3.7.0 | MIT | Desktop |
| [hypercore-errors](https://www.npmjs.com/package/hypercore-errors/v/1.5.0) | 1.5.0 | Apache-2.0 | Desktop |
| [hypercore-id-encoding](https://www.npmjs.com/package/hypercore-id-encoding/v/1.3.0) | 1.3.0 | Apache-2.0 | Desktop |
| [hypercore-storage](https://www.npmjs.com/package/hypercore-storage/v/3.4.0) | 3.4.0 | Apache-2.0 | Desktop |
| [hyperdht](https://www.npmjs.com/package/hyperdht/v/6.37.0) | 6.37.0 | MIT | Desktop |
| [hyperdht-address](https://www.npmjs.com/package/hyperdht-address/v/1.1.1) | 1.1.1 | Apache-2.0 | Desktop |
| [hyperdrive](https://www.npmjs.com/package/hyperdrive/v/13.3.4) | 13.3.4 | Apache-2.0 | Desktop |
| [hyperschema](https://www.npmjs.com/package/hyperschema/v/1.26.2) | 1.26.2 | Apache-2.0 | Desktop |
| [hyperswarm](https://www.npmjs.com/package/hyperswarm/v/4.17.2) | 4.17.2 | MIT | Desktop |
| [idb](https://www.npmjs.com/package/idb/v/7.1.1) | 7.1.1 | ISC | Tooling / other targets |
| [ignore](https://www.npmjs.com/package/ignore/v/5.3.2) | 5.3.2 | MIT | Tooling / other targets |
| [ignore](https://www.npmjs.com/package/ignore/v/7.0.16) | 7.0.16 | MIT | Tooling / other targets |
| [immediate](https://www.npmjs.com/package/immediate/v/3.0.6) | 3.0.6 | MIT | Tooling / other targets |
| [import-fresh](https://www.npmjs.com/package/import-fresh/v/3.3.1) | 3.3.1 | MIT | Tooling / other targets |
| [imurmurhash](https://www.npmjs.com/package/imurmurhash/v/0.1.4) | 0.1.4 | MIT | Tooling / other targets |
| [index-encoder](https://www.npmjs.com/package/index-encoder/v/3.5.0) | 3.5.0 | Apache-2.0 | Desktop |
| [inflight](https://www.npmjs.com/package/inflight/v/1.0.6) | 1.0.6 | ISC | Tooling / other targets |
| [inherits](https://www.npmjs.com/package/inherits/v/2.0.4) | 2.0.4 | ISC | Tooling / other targets |
| [ini](https://www.npmjs.com/package/ini/v/1.3.8) | 1.3.8 | ISC | Tooling / other targets |
| [internal-slot](https://www.npmjs.com/package/internal-slot/v/1.1.0) | 1.1.0 | MIT | Tooling / other targets |
| [is-any-array](https://www.npmjs.com/package/is-any-array/v/0.1.1) | 0.1.1 | MIT | Tooling / other targets |
| [is-any-array](https://www.npmjs.com/package/is-any-array/v/3.0.0) | 3.0.0 | MIT | Web |
| [is-array-buffer](https://www.npmjs.com/package/is-array-buffer/v/3.0.5) | 3.0.5 | MIT | Tooling / other targets |
| [is-arrayish](https://www.npmjs.com/package/is-arrayish/v/0.2.1) | 0.2.1 | MIT | Tooling / other targets |
| [is-async-function](https://www.npmjs.com/package/is-async-function/v/2.1.1) | 2.1.1 | MIT | Tooling / other targets |
| [is-bigint](https://www.npmjs.com/package/is-bigint/v/1.1.0) | 1.1.0 | MIT | Tooling / other targets |
| [is-boolean-object](https://www.npmjs.com/package/is-boolean-object/v/1.2.2) | 1.2.2 | MIT | Tooling / other targets |
| [is-callable](https://www.npmjs.com/package/is-callable/v/1.2.7) | 1.2.7 | MIT | Tooling / other targets |
| [is-core-module](https://www.npmjs.com/package/is-core-module/v/2.18.0) | 2.18.0 | MIT | Tooling / other targets |
| [is-data-view](https://www.npmjs.com/package/is-data-view/v/1.0.2) | 1.0.2 | MIT | Tooling / other targets |
| [is-date-object](https://www.npmjs.com/package/is-date-object/v/1.1.0) | 1.1.0 | MIT | Tooling / other targets |
| [is-document.all](https://www.npmjs.com/package/is-document.all/v/1.0.0) | 1.0.0 | MIT | Tooling / other targets |
| [is-extglob](https://www.npmjs.com/package/is-extglob/v/2.1.1) | 2.1.1 | MIT | Tooling / other targets |
| [is-finalizationregistry](https://www.npmjs.com/package/is-finalizationregistry/v/1.1.1) | 1.1.1 | MIT | Tooling / other targets |
| [is-fullwidth-code-point](https://www.npmjs.com/package/is-fullwidth-code-point/v/3.0.0) | 3.0.0 | MIT | Tooling / other targets |
| [is-generator-function](https://www.npmjs.com/package/is-generator-function/v/1.1.2) | 1.1.2 | MIT | Tooling / other targets |
| [is-glob](https://www.npmjs.com/package/is-glob/v/4.0.3) | 4.0.3 | MIT | Tooling / other targets |
| [is-map](https://www.npmjs.com/package/is-map/v/2.0.3) | 2.0.3 | MIT | Tooling / other targets |
| [is-module](https://www.npmjs.com/package/is-module/v/1.0.0) | 1.0.0 | MIT | Tooling / other targets |
| [is-negative-zero](https://www.npmjs.com/package/is-negative-zero/v/2.0.3) | 2.0.3 | MIT | Tooling / other targets |
| [is-number](https://www.npmjs.com/package/is-number/v/7.0.0) | 7.0.0 | MIT | Tooling / other targets |
| [is-number-object](https://www.npmjs.com/package/is-number-object/v/1.1.1) | 1.1.1 | MIT | Tooling / other targets |
| [is-obj](https://www.npmjs.com/package/is-obj/v/1.0.1) | 1.0.1 | MIT | Tooling / other targets |
| [is-options](https://www.npmjs.com/package/is-options/v/1.0.2) | 1.0.2 | MIT | Desktop |
| [is-plain-object](https://www.npmjs.com/package/is-plain-object/v/5.1.0) | 5.1.0 | MIT | Tooling / other targets |
| [is-property](https://www.npmjs.com/package/is-property/v/1.0.2) | 1.0.2 | MIT | Desktop |
| [is-regex](https://www.npmjs.com/package/is-regex/v/1.2.1) | 1.2.1 | MIT | Tooling / other targets |
| [is-regexp](https://www.npmjs.com/package/is-regexp/v/1.0.0) | 1.0.0 | MIT | Tooling / other targets |
| [is-set](https://www.npmjs.com/package/is-set/v/2.0.3) | 2.0.3 | MIT | Tooling / other targets |
| [is-shared-array-buffer](https://www.npmjs.com/package/is-shared-array-buffer/v/1.0.4) | 1.0.4 | MIT | Tooling / other targets |
| [is-stream](https://www.npmjs.com/package/is-stream/v/2.0.1) | 2.0.1 | MIT | Tooling / other targets |
| [is-string](https://www.npmjs.com/package/is-string/v/1.1.1) | 1.1.1 | MIT | Tooling / other targets |
| [is-symbol](https://www.npmjs.com/package/is-symbol/v/1.1.1) | 1.1.1 | MIT | Tooling / other targets |
| [is-typed-array](https://www.npmjs.com/package/is-typed-array/v/1.1.15) | 1.1.15 | MIT | Tooling / other targets |
| [is-weakmap](https://www.npmjs.com/package/is-weakmap/v/2.0.2) | 2.0.2 | MIT | Tooling / other targets |
| [is-weakref](https://www.npmjs.com/package/is-weakref/v/1.1.1) | 1.1.1 | MIT | Tooling / other targets |
| [is-weakset](https://www.npmjs.com/package/is-weakset/v/2.0.4) | 2.0.4 | MIT | Tooling / other targets |
| [isarray](https://www.npmjs.com/package/isarray/v/1.0.0) | 1.0.0 | MIT | Tooling / other targets |
| [isarray](https://www.npmjs.com/package/isarray/v/2.0.5) | 2.0.5 | MIT | Tooling / other targets |
| [isbinaryfile](https://www.npmjs.com/package/isbinaryfile/v/4.0.10) | 4.0.10 | MIT | Tooling / other targets |
| [isbinaryfile](https://www.npmjs.com/package/isbinaryfile/v/5.0.7) | 5.0.7 | MIT | Tooling / other targets |
| [isexe](https://www.npmjs.com/package/isexe/v/2.0.0) | 2.0.0 | ISC | Tooling / other targets |
| [isexe](https://www.npmjs.com/package/isexe/v/3.1.5) | 3.1.5 | BlueOak-1.0.0 | Tooling / other targets |
| [isexe](https://www.npmjs.com/package/isexe/v/4.0.0) | 4.0.0 | BlueOak-1.0.0 | Tooling / other targets |
| [isomorphic.js](https://www.npmjs.com/package/isomorphic.js/v/0.2.5) | 0.2.5 | MIT | Desktop |
| [jackspeak](https://www.npmjs.com/package/jackspeak/v/4.2.3) | 4.2.3 | BlueOak-1.0.0 | Tooling / other targets |
| [jake](https://www.npmjs.com/package/jake/v/10.9.4) | 10.9.4 | Apache-2.0 | Tooling / other targets |
| [jiti](https://www.npmjs.com/package/jiti/v/2.7.0) | 2.7.0 | MIT | Tooling / other targets |
| [js-tokens](https://www.npmjs.com/package/js-tokens/v/4.0.0) | 4.0.0 | MIT | Tooling / other targets |
| [js-yaml](https://www.npmjs.com/package/js-yaml/v/4.3.2) | 4.3.2 | MIT | Desktop |
| [jsesc](https://www.npmjs.com/package/jsesc/v/3.1.0) | 3.1.0 | MIT | Tooling / other targets |
| [json-bignum](https://www.npmjs.com/package/json-bignum/v/0.0.3) | 0.0.3 | MIT | Tooling / other targets |
| [json-buffer](https://www.npmjs.com/package/json-buffer/v/3.0.1) | 3.0.1 | MIT | Tooling / other targets |
| [json-parse-even-better-errors](https://www.npmjs.com/package/json-parse-even-better-errors/v/2.3.1) | 2.3.1 | MIT | Tooling / other targets |
| [json-schema-traverse](https://www.npmjs.com/package/json-schema-traverse/v/1.0.0) | 1.0.0 | MIT | Tooling / other targets |
| [json-stringify-safe](https://www.npmjs.com/package/json-stringify-safe/v/5.0.1) | 5.0.1 | ISC | Tooling / other targets |
| [json5](https://www.npmjs.com/package/json5/v/2.2.3) | 2.2.3 | MIT | Tooling / other targets |
| [jsonfile](https://www.npmjs.com/package/jsonfile/v/4.0.0) | 4.0.0 | MIT | Tooling / other targets |
| [jsonfile](https://www.npmjs.com/package/jsonfile/v/6.2.1) | 6.2.1 | MIT | Desktop |
| [jsonpointer](https://www.npmjs.com/package/jsonpointer/v/5.0.1) | 5.0.1 | MIT | Tooling / other targets |
| [jsrealb](https://www.npmjs.com/package/jsrealb/v/4.6.5) | 4.6.5 | ISC | Tooling / other targets |
| [jsrealb](https://www.npmjs.com/package/jsrealb/v/5.6.0) | 5.6.0 | ISC metadata, see [source and data terms](#jsrealb-560) | Web |
| [jstat](https://www.npmjs.com/package/jstat/v/1.9.6) | 1.9.6 | MIT | Web |
| [jszip](https://www.npmjs.com/package/jszip/v/3.10.1) | 3.10.1 | (MIT OR GPL-3.0-or-later) | Web |
| [kademlia-routing-table](https://www.npmjs.com/package/kademlia-routing-table/v/1.0.6) | 1.0.6 | MIT | Desktop |
| [keyv](https://www.npmjs.com/package/keyv/v/4.5.4) | 4.5.4 | MIT | Tooling / other targets |
| [keyv](https://www.npmjs.com/package/keyv/v/5.6.0) | 5.6.0 | MIT | Tooling / other targets |
| [kind-of](https://www.npmjs.com/package/kind-of/v/6.0.3) | 6.0.3 | MIT | Tooling / other targets |
| [known-css-properties](https://www.npmjs.com/package/known-css-properties/v/0.37.0) | 0.37.0 | MIT | Tooling / other targets |
| [lazy-val](https://www.npmjs.com/package/lazy-val/v/1.0.5) | 1.0.5 | MIT | Desktop |
| [leven](https://www.npmjs.com/package/leven/v/3.1.0) | 3.1.0 | MIT | Tooling / other targets |
| [lib0](https://www.npmjs.com/package/lib0/v/0.2.120) | 0.2.120 | MIT | Web, Desktop |
| [lie](https://www.npmjs.com/package/lie/v/3.3.0) | 3.3.0 | MIT | Tooling / other targets |
| [lines-and-columns](https://www.npmjs.com/package/lines-and-columns/v/1.2.4) | 1.2.4 | MIT | Tooling / other targets |
| [linkifyjs](https://www.npmjs.com/package/linkifyjs/v/4.3.3) | 4.3.3 | MIT | Web |
| [lit-html](https://www.npmjs.com/package/lit-html/v/3.3.3) | 3.3.3 | BSD-3-Clause | Web |
| [lodash](https://www.npmjs.com/package/lodash/v/4.18.1) | 4.18.1 | MIT | Tooling / other targets |
| [lodash.camelcase](https://www.npmjs.com/package/lodash.camelcase/v/4.3.0) | 4.3.0 | MIT | Tooling / other targets |
| [lodash.debounce](https://www.npmjs.com/package/lodash.debounce/v/4.0.8) | 4.0.8 | MIT | Tooling / other targets |
| [lodash.escaperegexp](https://www.npmjs.com/package/lodash.escaperegexp/v/4.1.2) | 4.1.2 | MIT | Desktop |
| [lodash.isequal](https://www.npmjs.com/package/lodash.isequal/v/4.5.0) | 4.5.0 | MIT | Desktop |
| [lop](https://www.npmjs.com/package/lop/v/0.4.2) | 0.4.2 | BSD-2-Clause | Web |
| [lowercase-keys](https://www.npmjs.com/package/lowercase-keys/v/2.0.0) | 2.0.0 | MIT | Tooling / other targets |
| [lru-cache](https://www.npmjs.com/package/lru-cache/v/11.5.3) | 11.5.3 | BlueOak-1.0.0 | Tooling / other targets |
| [lru-cache](https://www.npmjs.com/package/lru-cache/v/5.1.1) | 5.1.1 | ISC | Tooling / other targets |
| [lru-cache](https://www.npmjs.com/package/lru-cache/v/6.0.0) | 6.0.0 | ISC | Tooling / other targets |
| [magic-string](https://www.npmjs.com/package/magic-string/v/0.30.21) | 0.30.21 | MIT | Tooling / other targets |
| [mammoth](https://www.npmjs.com/package/mammoth/v/1.11.0) | 1.11.0 | BSD-2-Clause | Web |
| [matcher](https://www.npmjs.com/package/matcher/v/3.0.0) | 3.0.0 | MIT | Tooling / other targets |
| [math-intrinsics](https://www.npmjs.com/package/math-intrinsics/v/1.1.0) | 1.1.0 | MIT | Tooling / other targets |
| [mathml-tag-names](https://www.npmjs.com/package/mathml-tag-names/v/2.1.3) | 2.1.3 | MIT | Tooling / other targets |
| [mdn-data](https://www.npmjs.com/package/mdn-data/v/2.27.1) | 2.27.1 | CC0-1.0 | Tooling / other targets |
| [meow](https://www.npmjs.com/package/meow/v/13.2.0) | 13.2.0 | MIT | Tooling / other targets |
| [merge2](https://www.npmjs.com/package/merge2/v/1.4.1) | 1.4.1 | MIT | Tooling / other targets |
| [micromatch](https://www.npmjs.com/package/micromatch/v/4.0.8) | 4.0.8 | MIT | Tooling / other targets |
| [mime](https://www.npmjs.com/package/mime/v/2.6.0) | 2.6.0 | MIT | Tooling / other targets |
| [mime-db](https://www.npmjs.com/package/mime-db/v/1.52.0) | 1.52.0 | MIT | Tooling / other targets |
| [mime-types](https://www.npmjs.com/package/mime-types/v/2.1.35) | 2.1.35 | MIT | Tooling / other targets |
| [mimic-response](https://www.npmjs.com/package/mimic-response/v/1.0.1) | 1.0.1 | MIT | Tooling / other targets |
| [mimic-response](https://www.npmjs.com/package/mimic-response/v/3.1.0) | 3.1.0 | MIT | Tooling / other targets |
| [minimatch](https://www.npmjs.com/package/minimatch/v/10.2.6) | 10.2.6 | BlueOak-1.0.0 | Tooling / other targets |
| [minimatch](https://www.npmjs.com/package/minimatch/v/3.1.5) | 3.1.5 | ISC | Tooling / other targets |
| [minimatch](https://www.npmjs.com/package/minimatch/v/5.1.9) | 5.1.9 | ISC | Tooling / other targets |
| [minimatch](https://www.npmjs.com/package/minimatch/v/9.0.9) | 9.0.9 | ISC | Tooling / other targets |
| [minimist](https://www.npmjs.com/package/minimist/v/1.2.8) | 1.2.8 | MIT | Tooling / other targets |
| [minipass](https://www.npmjs.com/package/minipass/v/7.1.3) | 7.1.3 | BlueOak-1.0.0 | Tooling / other targets |
| [minizlib](https://www.npmjs.com/package/minizlib/v/3.1.0) | 3.1.0 | MIT | Tooling / other targets |
| [mirror-drive](https://www.npmjs.com/package/mirror-drive/v/1.14.3) | 1.14.3 | Apache-2.0 | Desktop |
| [mkdirp](https://www.npmjs.com/package/mkdirp/v/0.5.6) | 0.5.6 | MIT | Tooling / other targets |
| [ml-array-max](https://www.npmjs.com/package/ml-array-max/v/2.0.0) | 2.0.0 | MIT | Tooling / other targets |
| [ml-array-min](https://www.npmjs.com/package/ml-array-min/v/2.0.0) | 2.0.0 | MIT | Tooling / other targets |
| [ml-array-rescale](https://www.npmjs.com/package/ml-array-rescale/v/2.0.0) | 2.0.0 | MIT | Tooling / other targets |
| [ml-levenberg-marquardt](https://www.npmjs.com/package/ml-levenberg-marquardt/v/2.1.1) | 2.1.1 | MIT | Web |
| [ml-matrix](https://www.npmjs.com/package/ml-matrix/v/6.15.1) | 6.15.1 | MIT | Web |
| [ms](https://www.npmjs.com/package/ms/v/2.1.3) | 2.1.3 | MIT | Desktop |
| [mutexify](https://www.npmjs.com/package/mutexify/v/1.4.0) | 1.4.0 | MIT | Desktop |
| [nanoassert](https://www.npmjs.com/package/nanoassert/v/2.0.0) | 2.0.0 | ISC | Desktop |
| [nanoid](https://www.npmjs.com/package/nanoid/v/3.3.18) | 3.3.18 | MIT | Tooling / other targets |
| [nat-sampler](https://www.npmjs.com/package/nat-sampler/v/1.0.1) | 1.0.1 | MIT | Desktop |
| [node-abi](https://www.npmjs.com/package/node-abi/v/4.43.0) | 4.43.0 | MIT | Tooling / other targets |
| [node-api-version](https://www.npmjs.com/package/node-api-version/v/0.2.1) | 0.2.1 | MIT | Tooling / other targets |
| [node-gyp](https://www.npmjs.com/package/node-gyp/v/12.4.0) | 12.4.0 | MIT | Tooling / other targets |
| [node-int64](https://www.npmjs.com/package/node-int64/v/0.4.0) | 0.4.0 | MIT | Tooling / other targets |
| [node-releases](https://www.npmjs.com/package/node-releases/v/2.0.65) | 2.0.65 | MIT | Tooling / other targets |
| [noise-curve-ed](https://www.npmjs.com/package/noise-curve-ed/v/2.1.0) | 2.1.0 | ISC | Desktop |
| [noise-handshake](https://www.npmjs.com/package/noise-handshake/v/4.2.1) | 4.2.1 | Apache-2.0 | Desktop |
| [nopt](https://www.npmjs.com/package/nopt/v/9.0.0) | 9.0.0 | ISC | Tooling / other targets |
| [normalize-path](https://www.npmjs.com/package/normalize-path/v/3.0.0) | 3.0.0 | MIT | Tooling / other targets |
| [normalize-url](https://www.npmjs.com/package/normalize-url/v/6.1.0) | 6.1.0 | MIT | Tooling / other targets |
| [object-inspect](https://www.npmjs.com/package/object-inspect/v/1.13.4) | 1.13.4 | MIT | Tooling / other targets |
| [object-keys](https://www.npmjs.com/package/object-keys/v/1.1.1) | 1.1.1 | MIT | Tooling / other targets |
| [object.assign](https://www.npmjs.com/package/object.assign/v/4.1.7) | 4.1.7 | MIT | Tooling / other targets |
| [once](https://www.npmjs.com/package/once/v/1.4.0) | 1.4.0 | ISC | Tooling / other targets |
| [option](https://www.npmjs.com/package/option/v/0.2.4) | 0.2.4 | BSD-2-Clause | Web |
| [orderedmap](https://www.npmjs.com/package/orderedmap/v/2.1.1) | 2.1.1 | MIT | Web |
| [own-keys](https://www.npmjs.com/package/own-keys/v/1.0.2) | 1.0.2 | MIT | Tooling / other targets |
| [p-cancelable](https://www.npmjs.com/package/p-cancelable/v/2.1.1) | 2.1.1 | MIT | Tooling / other targets |
| [p-limit](https://www.npmjs.com/package/p-limit/v/3.1.0) | 3.1.0 | MIT | Tooling / other targets |
| [package-json-from-dist](https://www.npmjs.com/package/package-json-from-dist/v/1.0.1) | 1.0.1 | BlueOak-1.0.0 | Tooling / other targets |
| [pako](https://www.npmjs.com/package/pako/v/1.0.11) | 1.0.11 | (MIT AND Zlib) | Web |
| [parent-module](https://www.npmjs.com/package/parent-module/v/1.0.1) | 1.0.1 | MIT | Tooling / other targets |
| [parse-json](https://www.npmjs.com/package/parse-json/v/5.2.0) | 5.2.0 | MIT | Tooling / other targets |
| [path-is-absolute](https://www.npmjs.com/package/path-is-absolute/v/1.0.1) | 1.0.1 | MIT | Tooling / other targets |
| [path-key](https://www.npmjs.com/package/path-key/v/3.1.1) | 3.1.1 | MIT | Tooling / other targets |
| [path-parse](https://www.npmjs.com/package/path-parse/v/1.0.7) | 1.0.7 | MIT | Tooling / other targets |
| [path-scurry](https://www.npmjs.com/package/path-scurry/v/2.0.2) | 2.0.2 | BlueOak-1.0.0 | Tooling / other targets |
| [path-type](https://www.npmjs.com/package/path-type/v/4.0.0) | 4.0.0 | MIT | Tooling / other targets |
| [pdf-lib](https://www.npmjs.com/package/pdf-lib/v/1.17.1) | 1.17.1 | MIT | Web |
| [pdfjs-dist](https://www.npmjs.com/package/pdfjs-dist/v/5.4.149) | 5.4.149 | Apache-2.0 | Web |
| [pe-library](https://www.npmjs.com/package/pe-library/v/0.4.1) | 0.4.1 | MIT | Tooling / other targets |
| [picocolors](https://www.npmjs.com/package/picocolors/v/1.1.1) | 1.1.1 | ISC | Tooling / other targets |
| [picomatch](https://www.npmjs.com/package/picomatch/v/2.3.2) | 2.3.2 | MIT | Tooling / other targets |
| [picomatch](https://www.npmjs.com/package/picomatch/v/4.0.7) | 4.0.7 | MIT | Tooling / other targets |
| [pkijs](https://www.npmjs.com/package/pkijs/v/3.4.3) | 3.4.3 | BSD-3-Clause | Tooling / other targets |
| [playwright](https://www.npmjs.com/package/playwright/v/1.65.1) | 1.65.1 | Apache-2.0 | Tooling / other targets |
| [playwright-core](https://www.npmjs.com/package/playwright-core/v/1.65.1) | 1.65.1 | Apache-2.0 | Tooling / other targets |
| [plist](https://www.npmjs.com/package/plist/v/3.1.0) | 3.1.0 | MIT | Tooling / other targets |
| [possible-typed-array-names](https://www.npmjs.com/package/possible-typed-array-names/v/1.1.0) | 1.1.0 | MIT | Tooling / other targets |
| [postcss](https://www.npmjs.com/package/postcss/v/8.5.26) | 8.5.26 | MIT | Tooling / other targets |
| [postcss-resolve-nested-selector](https://www.npmjs.com/package/postcss-resolve-nested-selector/v/0.1.7) | 0.1.7 | MIT | Tooling / other targets |
| [postcss-safe-parser](https://www.npmjs.com/package/postcss-safe-parser/v/7.1.0) | 7.1.0 | MIT | Tooling / other targets |
| [postcss-selector-parser](https://www.npmjs.com/package/postcss-selector-parser/v/7.2.1) | 7.2.1 | MIT | Tooling / other targets |
| [postcss-value-parser](https://www.npmjs.com/package/postcss-value-parser/v/4.2.0) | 4.2.0 | MIT | Tooling / other targets |
| [postject](https://www.npmjs.com/package/postject/v/1.0.0-alpha.6) | 1.0.0-alpha.6 | MIT | Tooling / other targets |
| [pretty-bytes](https://www.npmjs.com/package/pretty-bytes/v/5.6.0) | 5.6.0 | MIT | Tooling / other targets |
| [pretty-bytes](https://www.npmjs.com/package/pretty-bytes/v/6.1.1) | 6.1.1 | MIT | Tooling / other targets |
| [proc-log](https://www.npmjs.com/package/proc-log/v/6.1.0) | 6.1.0 | ISC | Tooling / other targets |
| [process-nextick-args](https://www.npmjs.com/package/process-nextick-args/v/2.0.1) | 2.0.1 | MIT | Tooling / other targets |
| [progress](https://www.npmjs.com/package/progress/v/2.0.3) | 2.0.3 | MIT | Tooling / other targets |
| [promise-retry](https://www.npmjs.com/package/promise-retry/v/2.0.1) | 2.0.1 | MIT | Tooling / other targets |
| [proper-lockfile](https://www.npmjs.com/package/proper-lockfile/v/4.1.2) | 4.1.2 | MIT | Tooling / other targets |
| [prosemirror-changeset](https://www.npmjs.com/package/prosemirror-changeset/v/2.4.2) | 2.4.2 | MIT | Tooling / other targets |
| [prosemirror-commands](https://www.npmjs.com/package/prosemirror-commands/v/1.7.2) | 1.7.2 | MIT | Web |
| [prosemirror-dropcursor](https://www.npmjs.com/package/prosemirror-dropcursor/v/1.8.3) | 1.8.3 | MIT | Web |
| [prosemirror-gapcursor](https://www.npmjs.com/package/prosemirror-gapcursor/v/1.4.1) | 1.4.1 | MIT | Web |
| [prosemirror-history](https://www.npmjs.com/package/prosemirror-history/v/1.5.0) | 1.5.0 | MIT | Web |
| [prosemirror-inputrules](https://www.npmjs.com/package/prosemirror-inputrules/v/1.5.1) | 1.5.1 | MIT | Tooling / other targets |
| [prosemirror-keymap](https://www.npmjs.com/package/prosemirror-keymap/v/1.2.3) | 1.2.3 | MIT | Web |
| [prosemirror-model](https://www.npmjs.com/package/prosemirror-model/v/1.25.11) | 1.25.11 | MIT | Web |
| [prosemirror-schema-list](https://www.npmjs.com/package/prosemirror-schema-list/v/1.5.1) | 1.5.1 | MIT | Web |
| [prosemirror-state](https://www.npmjs.com/package/prosemirror-state/v/1.4.4) | 1.4.4 | MIT | Web |
| [prosemirror-tables](https://www.npmjs.com/package/prosemirror-tables/v/1.8.5) | 1.8.5 | MIT | Web |
| [prosemirror-transform](https://www.npmjs.com/package/prosemirror-transform/v/1.12.0) | 1.12.0 | MIT | Web |
| [prosemirror-view](https://www.npmjs.com/package/prosemirror-view/v/1.42.3) | 1.42.3 | MIT | Web |
| [protocol-buffers-encodings](https://www.npmjs.com/package/protocol-buffers-encodings/v/1.2.0) | 1.2.0 | MIT | Desktop |
| [protomux](https://www.npmjs.com/package/protomux/v/3.13.1) | 3.13.1 | MIT | Desktop |
| [protomux-wakeup](https://www.npmjs.com/package/protomux-wakeup/v/2.9.3) | 2.9.3 | Apache-2.0 | Desktop |
| [pump](https://www.npmjs.com/package/pump/v/3.0.4) | 3.0.4 | MIT | Tooling / other targets |
| [pvtsutils](https://www.npmjs.com/package/pvtsutils/v/1.3.6) | 1.3.6 | MIT | Tooling / other targets |
| [pvutils](https://www.npmjs.com/package/pvutils/v/1.2.0) | 1.2.0 | MIT | Tooling / other targets |
| [qified](https://www.npmjs.com/package/qified/v/0.10.1) | 0.10.1 | MIT | Tooling / other targets |
| [queue-microtask](https://www.npmjs.com/package/queue-microtask/v/1.2.3) | 1.2.3 | MIT | Tooling / other targets |
| [queue-tick](https://www.npmjs.com/package/queue-tick/v/1.0.1) | 1.0.1 | MIT | Desktop |
| [quick-lru](https://www.npmjs.com/package/quick-lru/v/5.1.1) | 5.1.1 | MIT | Tooling / other targets |
| [quickbit-native](https://www.npmjs.com/package/quickbit-native/v/2.4.9) | 2.4.9 | Apache-2.0 | Desktop |
| [quickbit-universal](https://www.npmjs.com/package/quickbit-universal/v/2.2.1) | 2.2.1 | ISC | Desktop |
| [rabin-native](https://www.npmjs.com/package/rabin-native/v/2.0.1) | 2.0.1 | Apache-2.0 | Desktop |
| [rabin-stream](https://www.npmjs.com/package/rabin-stream/v/2.0.0) | 2.0.0 | Apache-2.0 | Desktop |
| [rache](https://www.npmjs.com/package/rache/v/1.0.1) | 1.0.1 | Apache-2.0 | Desktop |
| [random-array-iterator](https://www.npmjs.com/package/random-array-iterator/v/1.0.0) | 1.0.0 | MIT | Desktop |
| [read-binary-file-arch](https://www.npmjs.com/package/read-binary-file-arch/v/1.0.6) | 1.0.6 | MIT | Tooling / other targets |
| [readable-stream](https://www.npmjs.com/package/readable-stream/v/2.3.8) | 2.3.8 | MIT | Tooling / other targets |
| [ready-resource](https://www.npmjs.com/package/ready-resource/v/1.2.0) | 1.2.0 | MIT | Desktop |
| [record-cache](https://www.npmjs.com/package/record-cache/v/1.2.0) | 1.2.0 | MIT | Desktop |
| [refcounter](https://www.npmjs.com/package/refcounter/v/1.0.0) | 1.0.0 | Apache-2.0 | Desktop |
| [reflect.getprototypeof](https://www.npmjs.com/package/reflect.getprototypeof/v/1.0.10) | 1.0.10 | MIT | Tooling / other targets |
| [regenerate](https://www.npmjs.com/package/regenerate/v/1.5.0) | 1.5.0 | MIT | Tooling / other targets |
| [regenerate-unicode-properties](https://www.npmjs.com/package/regenerate-unicode-properties/v/10.3.0) | 10.3.0 | MIT | Tooling / other targets |
| [regexp.prototype.flags](https://www.npmjs.com/package/regexp.prototype.flags/v/1.5.4) | 1.5.4 | MIT | Tooling / other targets |
| [regexpu-core](https://www.npmjs.com/package/regexpu-core/v/6.5.4) | 6.5.4 | MIT | Tooling / other targets |
| [regjsgen](https://www.npmjs.com/package/regjsgen/v/0.8.0) | 0.8.0 | MIT | Tooling / other targets |
| [regjsparser](https://www.npmjs.com/package/regjsparser/v/0.14.1) | 0.14.1 | BSD-2-Clause | Tooling / other targets |
| [require-addon](https://www.npmjs.com/package/require-addon/v/1.3.0) | 1.3.0 | Apache-2.0 | Desktop |
| [require-directory](https://www.npmjs.com/package/require-directory/v/2.1.1) | 2.1.1 | MIT | Tooling / other targets |
| [require-from-string](https://www.npmjs.com/package/require-from-string/v/2.0.2) | 2.0.2 | MIT | Tooling / other targets |
| [resedit](https://www.npmjs.com/package/resedit/v/1.7.2) | 1.7.2 | MIT | Tooling / other targets |
| [resolve](https://www.npmjs.com/package/resolve/v/1.22.14) | 1.22.14 | MIT | Tooling / other targets |
| [resolve-alpn](https://www.npmjs.com/package/resolve-alpn/v/1.2.1) | 1.2.1 | MIT | Tooling / other targets |
| [resolve-from](https://www.npmjs.com/package/resolve-from/v/4.0.0) | 4.0.0 | MIT | Tooling / other targets |
| [resolve-from](https://www.npmjs.com/package/resolve-from/v/5.0.0) | 5.0.0 | MIT | Tooling / other targets |
| [resolve-reject-promise](https://www.npmjs.com/package/resolve-reject-promise/v/1.1.0) | 1.1.0 | MIT | Desktop |
| [resource-on-exit](https://www.npmjs.com/package/resource-on-exit/v/1.0.0) | 1.0.0 | Apache-2.0 | Desktop |
| [responselike](https://www.npmjs.com/package/responselike/v/2.0.1) | 2.0.1 | MIT | Tooling / other targets |
| [retry](https://www.npmjs.com/package/retry/v/0.12.0) | 0.12.0 | MIT | Tooling / other targets |
| [reusify](https://www.npmjs.com/package/reusify/v/1.1.0) | 1.1.0 | MIT | Tooling / other targets |
| [rimraf](https://www.npmjs.com/package/rimraf/v/2.6.3) | 2.6.3 | ISC | Tooling / other targets |
| [roarr](https://www.npmjs.com/package/roarr/v/2.15.4) | 2.15.4 | BSD-3-Clause | Tooling / other targets |
| [rocksdb-native](https://www.npmjs.com/package/rocksdb-native/v/3.19.7) | 3.19.7 | Apache-2.0 | Desktop |
| [rollup](https://www.npmjs.com/package/rollup/v/4.63.0) | 4.63.0 | MIT | Tooling / other targets |
| [rope-sequence](https://www.npmjs.com/package/rope-sequence/v/1.3.4) | 1.3.4 | MIT | Web |
| [run-parallel](https://www.npmjs.com/package/run-parallel/v/1.2.0) | 1.2.0 | MIT | Tooling / other targets |
| [safe-array-concat](https://www.npmjs.com/package/safe-array-concat/v/1.1.4) | 1.1.4 | MIT | Tooling / other targets |
| [safe-buffer](https://www.npmjs.com/package/safe-buffer/v/5.1.2) | 5.1.2 | MIT | Tooling / other targets |
| [safe-push-apply](https://www.npmjs.com/package/safe-push-apply/v/1.0.0) | 1.0.0 | MIT | Tooling / other targets |
| [safe-regex-test](https://www.npmjs.com/package/safe-regex-test/v/1.1.0) | 1.1.0 | MIT | Tooling / other targets |
| [safety-catch](https://www.npmjs.com/package/safety-catch/v/1.0.3) | 1.0.3 | MIT | Desktop |
| [same-data](https://www.npmjs.com/package/same-data/v/1.0.0) | 1.0.0 | MIT | Desktop |
| [sanitize-filename](https://www.npmjs.com/package/sanitize-filename/v/1.6.5) | 1.6.5 | WTFPL OR ISC | Tooling / other targets |
| [sax](https://www.npmjs.com/package/sax/v/1.6.1) | 1.6.1 | BlueOak-1.0.0 | Desktop |
| [scope-lock](https://www.npmjs.com/package/scope-lock/v/1.2.4) | 1.2.4 | Apache-2.0 | Desktop |
| [semver](https://www.npmjs.com/package/semver/v/5.7.3) | 5.7.3 | ISC | Tooling / other targets |
| [semver](https://www.npmjs.com/package/semver/v/6.3.2) | 6.3.2 | ISC | Tooling / other targets |
| [semver](https://www.npmjs.com/package/semver/v/7.7.4) | 7.7.4 | ISC | Desktop |
| [semver](https://www.npmjs.com/package/semver/v/7.8.6) | 7.8.6 | ISC | Tooling / other targets |
| [semver-compare](https://www.npmjs.com/package/semver-compare/v/1.0.0) | 1.0.0 | MIT | Tooling / other targets |
| [serialize-error](https://www.npmjs.com/package/serialize-error/v/7.0.1) | 7.0.1 | MIT | Tooling / other targets |
| [serialize-javascript](https://www.npmjs.com/package/serialize-javascript/v/7.1.4) | 7.1.4 | BSD-3-Clause | Tooling / other targets |
| [set-function-length](https://www.npmjs.com/package/set-function-length/v/1.2.2) | 1.2.2 | MIT | Tooling / other targets |
| [set-function-name](https://www.npmjs.com/package/set-function-name/v/2.0.2) | 2.0.2 | MIT | Tooling / other targets |
| [set-proto](https://www.npmjs.com/package/set-proto/v/1.0.0) | 1.0.0 | MIT | Tooling / other targets |
| [setimmediate](https://www.npmjs.com/package/setimmediate/v/1.0.5) | 1.0.5 | MIT | Tooling / other targets |
| [shebang-command](https://www.npmjs.com/package/shebang-command/v/2.0.0) | 2.0.0 | MIT | Tooling / other targets |
| [shebang-regex](https://www.npmjs.com/package/shebang-regex/v/3.0.0) | 3.0.0 | MIT | Tooling / other targets |
| [shuffled-priority-queue](https://www.npmjs.com/package/shuffled-priority-queue/v/2.1.0) | 2.1.0 | MIT | Desktop |
| [side-channel](https://www.npmjs.com/package/side-channel/v/1.1.1) | 1.1.1 | MIT | Tooling / other targets |
| [side-channel-list](https://www.npmjs.com/package/side-channel-list/v/1.0.1) | 1.0.1 | MIT | Tooling / other targets |
| [side-channel-map](https://www.npmjs.com/package/side-channel-map/v/1.0.1) | 1.0.1 | MIT | Tooling / other targets |
| [side-channel-weakmap](https://www.npmjs.com/package/side-channel-weakmap/v/1.0.2) | 1.0.2 | MIT | Tooling / other targets |
| [signal-exit](https://www.npmjs.com/package/signal-exit/v/3.0.7) | 3.0.7 | ISC | Tooling / other targets |
| [signal-exit](https://www.npmjs.com/package/signal-exit/v/4.1.0) | 4.1.0 | ISC | Tooling / other targets |
| [signal-promise](https://www.npmjs.com/package/signal-promise/v/1.0.3) | 1.0.3 | MIT | Desktop |
| [signed-varint](https://www.npmjs.com/package/signed-varint/v/2.0.1) | 2.0.1 | MIT | Desktop |
| [simdle-native](https://www.npmjs.com/package/simdle-native/v/1.3.10) | 1.3.10 | Apache-2.0 | Desktop |
| [simdle-universal](https://www.npmjs.com/package/simdle-universal/v/1.1.3) | 1.1.3 | ISC | Desktop |
| [simple-statistics](https://www.npmjs.com/package/simple-statistics/v/8.0.0) | 8.0.0 | ISC | Web |
| [simple-update-notifier](https://www.npmjs.com/package/simple-update-notifier/v/2.0.0) | 2.0.0 | MIT | Tooling / other targets |
| [slash](https://www.npmjs.com/package/slash/v/3.0.0) | 3.0.0 | MIT | Tooling / other targets |
| [slice-ansi](https://www.npmjs.com/package/slice-ansi/v/4.0.0) | 4.0.0 | MIT | Tooling / other targets |
| [smob](https://www.npmjs.com/package/smob/v/1.6.2) | 1.6.2 | MIT | Tooling / other targets |
| [sodium-native](https://www.npmjs.com/package/sodium-native/v/5.2.2) | 5.2.2 | MIT | Desktop |
| [sodium-secretstream](https://www.npmjs.com/package/sodium-secretstream/v/1.2.0) | 1.2.0 | MIT | Desktop |
| [sodium-universal](https://www.npmjs.com/package/sodium-universal/v/5.0.1) | 5.0.1 | MIT | Desktop |
| [source-map](https://www.npmjs.com/package/source-map/v/0.6.1) | 0.6.1 | BSD-3-Clause | Tooling / other targets |
| [source-map](https://www.npmjs.com/package/source-map/v/0.8.0) | 0.8.0 | BSD-3-Clause | Tooling / other targets |
| [source-map-js](https://www.npmjs.com/package/source-map-js/v/1.2.1) | 1.2.1 | BSD-3-Clause | Tooling / other targets |
| [source-map-support](https://www.npmjs.com/package/source-map-support/v/0.5.21) | 0.5.21 | MIT | Tooling / other targets |
| [speedometer](https://www.npmjs.com/package/speedometer/v/1.1.0) | 1.1.0 | MIT | Desktop |
| [sprintf-js](https://www.npmjs.com/package/sprintf-js/v/1.0.3) | 1.0.3 | BSD-3-Clause | Tooling / other targets |
| [sprintf-js](https://www.npmjs.com/package/sprintf-js/v/1.1.3) | 1.1.3 | BSD-3-Clause | Tooling / other targets |
| [stat-mode](https://www.npmjs.com/package/stat-mode/v/1.0.0) | 1.0.0 | MIT | Tooling / other targets |
| [stop-iteration-iterator](https://www.npmjs.com/package/stop-iteration-iterator/v/1.1.0) | 1.1.0 | MIT | Tooling / other targets |
| [streamx](https://www.npmjs.com/package/streamx/v/2.28.1) | 2.28.1 | MIT | Desktop |
| [string-width](https://www.npmjs.com/package/string-width/v/4.2.3) | 4.2.3 | MIT | Tooling / other targets |
| [string.prototype.matchall](https://www.npmjs.com/package/string.prototype.matchall/v/4.1.0) | 4.1.0 | MIT | Tooling / other targets |
| [string.prototype.trim](https://www.npmjs.com/package/string.prototype.trim/v/1.2.11) | 1.2.11 | MIT | Tooling / other targets |
| [string.prototype.trimend](https://www.npmjs.com/package/string.prototype.trimend/v/1.0.10) | 1.0.10 | MIT | Tooling / other targets |
| [string.prototype.trimstart](https://www.npmjs.com/package/string.prototype.trimstart/v/1.0.8) | 1.0.8 | MIT | Tooling / other targets |
| [string_decoder](https://www.npmjs.com/package/string_decoder/v/1.1.1) | 1.1.1 | MIT | Tooling / other targets |
| [stringify-object](https://www.npmjs.com/package/stringify-object/v/3.3.0) | 3.3.0 | BSD-2-Clause | Tooling / other targets |
| [strip-ansi](https://www.npmjs.com/package/strip-ansi/v/6.0.1) | 6.0.1 | MIT | Tooling / other targets |
| [strip-comments](https://www.npmjs.com/package/strip-comments/v/2.0.1) | 2.0.1 | MIT | Tooling / other targets |
| [stylelint](https://www.npmjs.com/package/stylelint/v/16.26.1) | 16.26.1 | MIT | Tooling / other targets |
| [sub-encoder](https://www.npmjs.com/package/sub-encoder/v/2.1.3) | 2.1.3 | Apache-2.0 | Desktop |
| [sumchecker](https://www.npmjs.com/package/sumchecker/v/3.0.1) | 3.0.1 | Apache-2.0 | Tooling / other targets |
| [supports-color](https://www.npmjs.com/package/supports-color/v/7.2.0) | 7.2.0 | MIT | Tooling / other targets |
| [supports-hyperlinks](https://www.npmjs.com/package/supports-hyperlinks/v/3.2.0) | 3.2.0 | MIT | Tooling / other targets |
| [supports-preserve-symlinks-flag](https://www.npmjs.com/package/supports-preserve-symlinks-flag/v/1.0.0) | 1.0.0 | MIT | Tooling / other targets |
| [svg-tags](https://www.npmjs.com/package/svg-tags/v/1.0.0) | 1.0.0 | MIT | Tooling / other targets |
| [table](https://www.npmjs.com/package/table/v/6.10.1) | 6.10.1 | BSD-3-Clause | Tooling / other targets |
| [table-layout](https://www.npmjs.com/package/table-layout/v/4.1.1) | 4.1.1 | MIT | Tooling / other targets |
| [tar](https://www.npmjs.com/package/tar/v/7.5.23) | 7.5.23 | BlueOak-1.0.0 | Tooling / other targets |
| [teex](https://www.npmjs.com/package/teex/v/1.0.1) | 1.0.1 | MIT | Desktop |
| [temp](https://www.npmjs.com/package/temp/v/0.9.4) | 0.9.4 | MIT | Tooling / other targets |
| [temp-dir](https://www.npmjs.com/package/temp-dir/v/2.0.0) | 2.0.0 | MIT | Tooling / other targets |
| [temp-file](https://www.npmjs.com/package/temp-file/v/3.4.0) | 3.4.0 | MIT | Tooling / other targets |
| [tempy](https://www.npmjs.com/package/tempy/v/0.6.0) | 0.6.0 | MIT | Tooling / other targets |
| [terser](https://www.npmjs.com/package/terser/v/5.51.2) | 5.51.2 | BSD-2-Clause | Tooling / other targets |
| [text-decoder](https://www.npmjs.com/package/text-decoder/v/1.2.7) | 1.2.7 | Apache-2.0 | Desktop |
| [time-ordered-set](https://www.npmjs.com/package/time-ordered-set/v/2.0.1) | 2.0.1 | MIT | Desktop |
| [timeout-refresh](https://www.npmjs.com/package/timeout-refresh/v/2.0.1) | 2.0.1 | MIT | Desktop |
| [tiny-async-pool](https://www.npmjs.com/package/tiny-async-pool/v/1.3.0) | 1.3.0 | MIT | Tooling / other targets |
| [tiny-buffer-map](https://www.npmjs.com/package/tiny-buffer-map/v/1.1.1) | 1.1.1 | MIT | Desktop |
| [tiny-typed-emitter](https://www.npmjs.com/package/tiny-typed-emitter/v/2.1.0) | 2.1.0 | MIT | Desktop |
| [tinyglobby](https://www.npmjs.com/package/tinyglobby/v/0.2.17) | 0.2.17 | MIT | Tooling / other targets |
| [tmp](https://www.npmjs.com/package/tmp/v/0.2.7) | 0.2.7 | MIT | Tooling / other targets |
| [tmp-promise](https://www.npmjs.com/package/tmp-promise/v/3.0.3) | 3.0.3 | MIT | Tooling / other targets |
| [to-regex-range](https://www.npmjs.com/package/to-regex-range/v/5.0.1) | 5.0.1 | MIT | Tooling / other targets |
| [truncate-utf8-bytes](https://www.npmjs.com/package/truncate-utf8-bytes/v/1.0.2) | 1.0.2 | WTFPL | Tooling / other targets |
| [tslib](https://www.npmjs.com/package/tslib/v/1.14.1) | 1.14.1 | 0BSD | Tooling / other targets |
| [tslib](https://www.npmjs.com/package/tslib/v/2.3.0) | 2.3.0 | 0BSD | Tooling / other targets |
| [tslib](https://www.npmjs.com/package/tslib/v/2.9.1) | 2.9.1 | 0BSD | Web |
| [type-fest](https://www.npmjs.com/package/type-fest/v/0.13.1) | 0.13.1 | (MIT OR CC0-1.0) | Tooling / other targets |
| [type-fest](https://www.npmjs.com/package/type-fest/v/0.16.0) | 0.16.0 | (MIT OR CC0-1.0) | Tooling / other targets |
| [typed-array-buffer](https://www.npmjs.com/package/typed-array-buffer/v/1.0.3) | 1.0.3 | MIT | Tooling / other targets |
| [typed-array-byte-length](https://www.npmjs.com/package/typed-array-byte-length/v/1.0.3) | 1.0.3 | MIT | Tooling / other targets |
| [typed-array-byte-offset](https://www.npmjs.com/package/typed-array-byte-offset/v/1.0.5) | 1.0.5 | MIT | Tooling / other targets |
| [typed-array-length](https://www.npmjs.com/package/typed-array-length/v/1.0.8) | 1.0.8 | MIT | Tooling / other targets |
| [typical](https://www.npmjs.com/package/typical/v/4.0.0) | 4.0.0 | MIT | Tooling / other targets |
| [typical](https://www.npmjs.com/package/typical/v/7.3.0) | 7.3.0 | MIT | Tooling / other targets |
| [udx-native](https://www.npmjs.com/package/udx-native/v/1.22.2) | 1.22.2 | Apache-2.0 | Desktop |
| [umap-js](https://www.npmjs.com/package/umap-js/v/1.4.0) | 1.4.0 | MIT | Web |
| [unbox-primitive](https://www.npmjs.com/package/unbox-primitive/v/1.1.0) | 1.1.0 | MIT | Tooling / other targets |
| [underscore](https://www.npmjs.com/package/underscore/v/1.13.8) | 1.13.8 | MIT | Web |
| [undici](https://www.npmjs.com/package/undici/v/6.29.1) | 6.29.1 | MIT | Desktop |
| [undici](https://www.npmjs.com/package/undici/v/7.30.2) | 7.30.2 | MIT | Tooling / other targets |
| [undici-types](https://www.npmjs.com/package/undici-types/v/6.21.0) | 6.21.0 | MIT | Tooling / other targets |
| [undici-types](https://www.npmjs.com/package/undici-types/v/7.24.6) | 7.24.6 | MIT | Tooling / other targets |
| [unicode-canonical-property-names-ecmascript](https://www.npmjs.com/package/unicode-canonical-property-names-ecmascript/v/2.0.1) | 2.0.1 | MIT | Tooling / other targets |
| [unicode-match-property-ecmascript](https://www.npmjs.com/package/unicode-match-property-ecmascript/v/2.0.0) | 2.0.0 | MIT | Tooling / other targets |
| [unicode-match-property-value-ecmascript](https://www.npmjs.com/package/unicode-match-property-value-ecmascript/v/2.2.1) | 2.2.1 | MIT | Tooling / other targets |
| [unicode-property-aliases-ecmascript](https://www.npmjs.com/package/unicode-property-aliases-ecmascript/v/2.2.0) | 2.2.0 | MIT | Tooling / other targets |
| [unique-string](https://www.npmjs.com/package/unique-string/v/2.0.0) | 2.0.0 | MIT | Tooling / other targets |
| [universalify](https://www.npmjs.com/package/universalify/v/0.1.2) | 0.1.2 | MIT | Tooling / other targets |
| [universalify](https://www.npmjs.com/package/universalify/v/2.0.1) | 2.0.1 | MIT | Desktop |
| [unix-path-resolve](https://www.npmjs.com/package/unix-path-resolve/v/1.0.2) | 1.0.2 | MIT | Desktop |
| [unordered-set](https://www.npmjs.com/package/unordered-set/v/2.0.1) | 2.0.1 | MIT | Desktop |
| [unslab](https://www.npmjs.com/package/unslab/v/1.3.1) | 1.3.1 | Apache-2.0 | Desktop |
| [unzipper](https://www.npmjs.com/package/unzipper/v/0.12.5) | 0.12.5 | MIT | Tooling / other targets |
| [upath](https://www.npmjs.com/package/upath/v/1.2.0) | 1.2.0 | MIT | Tooling / other targets |
| [update-browserslist-db](https://www.npmjs.com/package/update-browserslist-db/v/1.4.0) | 1.4.0 | MIT | Tooling / other targets |
| [utf8-byte-length](https://www.npmjs.com/package/utf8-byte-length/v/1.0.5) | 1.0.5 | (WTFPL OR MIT) | Tooling / other targets |
| [util-deprecate](https://www.npmjs.com/package/util-deprecate/v/1.0.2) | 1.0.2 | MIT | Tooling / other targets |
| [uuid](https://www.npmjs.com/package/uuid/v/14.0.2) | 14.0.2 | MIT | Web |
| [varint](https://www.npmjs.com/package/varint/v/5.0.0) | 5.0.0 | MIT | Desktop |
| [vite](https://www.npmjs.com/package/vite/v/5.4.21) | 5.4.21 | MIT | Tooling / other targets |
| [vite-plugin-pwa](https://www.npmjs.com/package/vite-plugin-pwa/v/2.0.0) | 2.0.0 | MIT | Tooling / other targets |
| [w3c-keyname](https://www.npmjs.com/package/w3c-keyname/v/2.2.8) | 2.2.8 | MIT | Web |
| [webcrypto-core](https://www.npmjs.com/package/webcrypto-core/v/1.9.2) | 1.9.2 | MIT | Tooling / other targets |
| [which](https://www.npmjs.com/package/which/v/1.3.1) | 1.3.1 | ISC | Tooling / other targets |
| [which](https://www.npmjs.com/package/which/v/2.0.2) | 2.0.2 | ISC | Tooling / other targets |
| [which](https://www.npmjs.com/package/which/v/5.0.0) | 5.0.0 | ISC | Tooling / other targets |
| [which](https://www.npmjs.com/package/which/v/6.0.1) | 6.0.1 | ISC | Tooling / other targets |
| [which-boxed-primitive](https://www.npmjs.com/package/which-boxed-primitive/v/1.1.1) | 1.1.1 | MIT | Tooling / other targets |
| [which-builtin-type](https://www.npmjs.com/package/which-builtin-type/v/1.2.1) | 1.2.1 | MIT | Tooling / other targets |
| [which-collection](https://www.npmjs.com/package/which-collection/v/1.0.2) | 1.0.2 | MIT | Tooling / other targets |
| [which-runtime](https://www.npmjs.com/package/which-runtime/v/1.4.0) | 1.4.0 | Apache-2.0 | Desktop |
| [which-typed-array](https://www.npmjs.com/package/which-typed-array/v/1.1.24) | 1.1.24 | MIT | Tooling / other targets |
| [wordwrapjs](https://www.npmjs.com/package/wordwrapjs/v/5.1.1) | 5.1.1 | MIT | Tooling / other targets |
| [workbox-background-sync](https://www.npmjs.com/package/workbox-background-sync/v/7.4.1) | 7.4.1 | MIT | Tooling / other targets |
| [workbox-broadcast-update](https://www.npmjs.com/package/workbox-broadcast-update/v/7.4.1) | 7.4.1 | MIT | Tooling / other targets |
| [workbox-build](https://www.npmjs.com/package/workbox-build/v/7.4.1) | 7.4.1 | MIT | Tooling / other targets |
| [workbox-cacheable-response](https://www.npmjs.com/package/workbox-cacheable-response/v/7.4.1) | 7.4.1 | MIT | Web |
| [workbox-core](https://www.npmjs.com/package/workbox-core/v/7.4.1) | 7.4.1 | MIT | Web |
| [workbox-expiration](https://www.npmjs.com/package/workbox-expiration/v/7.4.1) | 7.4.1 | MIT | Web |
| [workbox-google-analytics](https://www.npmjs.com/package/workbox-google-analytics/v/7.4.1) | 7.4.1 | MIT | Tooling / other targets |
| [workbox-navigation-preload](https://www.npmjs.com/package/workbox-navigation-preload/v/7.4.1) | 7.4.1 | MIT | Tooling / other targets |
| [workbox-precaching](https://www.npmjs.com/package/workbox-precaching/v/7.4.1) | 7.4.1 | MIT | Web |
| [workbox-range-requests](https://www.npmjs.com/package/workbox-range-requests/v/7.4.1) | 7.4.1 | MIT | Web |
| [workbox-recipes](https://www.npmjs.com/package/workbox-recipes/v/7.4.1) | 7.4.1 | MIT | Tooling / other targets |
| [workbox-routing](https://www.npmjs.com/package/workbox-routing/v/7.4.1) | 7.4.1 | MIT | Web |
| [workbox-strategies](https://www.npmjs.com/package/workbox-strategies/v/7.4.1) | 7.4.1 | MIT | Web |
| [workbox-streams](https://www.npmjs.com/package/workbox-streams/v/7.4.1) | 7.4.1 | MIT | Tooling / other targets |
| [workbox-sw](https://www.npmjs.com/package/workbox-sw/v/7.4.1) | 7.4.1 | MIT | Tooling / other targets |
| [workbox-window](https://www.npmjs.com/package/workbox-window/v/7.4.1) | 7.4.1 | MIT | Web |
| [wrap-ansi](https://www.npmjs.com/package/wrap-ansi/v/7.0.0) | 7.0.0 | MIT | Tooling / other targets |
| [wrappy](https://www.npmjs.com/package/wrappy/v/1.0.2) | 1.0.2 | ISC | Tooling / other targets |
| [write-file-atomic](https://www.npmjs.com/package/write-file-atomic/v/5.0.1) | 5.0.1 | ISC | Tooling / other targets |
| [ws](https://www.npmjs.com/package/ws/v/8.23.0) | 8.23.0 | MIT | Desktop |
| [xache](https://www.npmjs.com/package/xache/v/1.3.0) | 1.3.0 | MIT | Desktop |
| [xmlbuilder](https://www.npmjs.com/package/xmlbuilder/v/10.1.1) | 10.1.1 | MIT | Web |
| [xmlbuilder](https://www.npmjs.com/package/xmlbuilder/v/15.1.1) | 15.1.1 | MIT | Tooling / other targets |
| [y-protocols](https://www.npmjs.com/package/y-protocols/v/1.0.7) | 1.0.7 | MIT | Web |
| [y18n](https://www.npmjs.com/package/y18n/v/5.0.8) | 5.0.8 | ISC | Tooling / other targets |
| [yallist](https://www.npmjs.com/package/yallist/v/3.1.1) | 3.1.1 | ISC | Tooling / other targets |
| [yallist](https://www.npmjs.com/package/yallist/v/4.0.0) | 4.0.0 | ISC | Tooling / other targets |
| [yallist](https://www.npmjs.com/package/yallist/v/5.0.0) | 5.0.0 | BlueOak-1.0.0 | Tooling / other targets |
| [yargs](https://www.npmjs.com/package/yargs/v/17.7.3) | 17.7.3 | MIT | Tooling / other targets |
| [yargs-parser](https://www.npmjs.com/package/yargs-parser/v/21.1.1) | 21.1.1 | ISC | Tooling / other targets |
| [yjs](https://www.npmjs.com/package/yjs/v/13.6.33) | 13.6.33 | MIT | Web, Desktop |
| [yocto-queue](https://www.npmjs.com/package/yocto-queue/v/0.1.0) | 0.1.0 | MIT | Tooling / other targets |
| [z32](https://www.npmjs.com/package/z32/v/1.1.0) | 1.1.0 | MIT | Desktop |
| [zrender](https://www.npmjs.com/package/zrender/v/6.1.0) | 6.1.0 | BSD-3-Clause | Web |
