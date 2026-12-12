# OCR and page layout dependencies

The layout endpoint imports these packages locally so both can use the headless OpenCV build in `requirements.txt`. The models ship with the function for normal imports.

## Text detection and recognition

[RapidOCR](https://github.com/RapidAI/RapidOCR) supplies the Python package `rapidocr-onnxruntime` 1.4.4. RapidAI converted official PaddleOCR weights to ONNX. The upstream weights are copyright Baidu and/or the applicable PaddleOCR rights holders. ClassAct ships the detection, recognition and orientation models unmodified from that wheel.

The [model licence notice](https://github.com/RapidAI/RapidOCR/blob/0eef63ec6f4c73b61d94779a18aa9c164971bc4c/python/MODEL_LICENSES.md) covers the three files listed by hash in the [RapidOCR registry](https://github.com/RapidAI/RapidOCR/blob/0eef63ec6f4c73b61d94779a18aa9c164971bc4c/python/rapidocr/default_models.yaml). The code and these weights are licensed under [Apache-2.0](rapidocr_onnxruntime/LICENSE). Include the licence and applicable attribution in redistributions, retain any upstream notices and identify modifications.

## Page region classification

[RapidLayout](https://github.com/RapidAI/RapidLayout) supplies `rapid-layout` 1.2.1 and its [package licence](rapid_layout/LICENSE). ClassAct ships the default `layout_cdla.onnx` file unmodified from the wheel. Its SHA-256 matches the `pp_layout_cdla` entry in the [package registry](rapid_layout/configs/default_models.yaml). RapidAI declares Apache-2.0 on the [v1.2.0 model repository card](https://www.modelscope.cn/models/RapidAI/RapidLayout/resolve/v1.2.0/README.md). The [weight in that revision](https://www.modelscope.cn/models/RapidAI/RapidLayout/resolve/v1.2.0/onnx/pp_layout/layout_cdla.onnx) has SHA-256 `25b1f27ec56aa932a48f30cbd6293c358a156280f4b20b0a973bab210c39f62c`. PaddleOCR identifies the upstream detector as PicoDet trained on CDLA. Keep the Apache licence and upstream credits with the unmodified weight, preserve applicable notices and identify changes. The training corpus is a separate work. [PaddleOCR model list](https://github.com/PaddlePaddle/PaddleOCR/blob/main/docs/version2.x/ppstructure/models_list.en.md)

The model resolver can download a missing or mismatched layout weight from its registry. The endpoint falls back to position-based classification if layout inference is unavailable.

## Distribution record

The vendored code and configuration files match the corresponding paths in the [RapidOCR wheel](https://pypi.org/project/rapidocr-onnxruntime/1.4.4/#files) (SHA-256 `971d7d5f223a7a808662229df1ef69893809d8457d834e6373d3854bc1782cbf`) and [RapidLayout wheel](https://pypi.org/project/rapid-layout/1.2.1/#files) (`7d424dcaa92c7cfd9c1c45bc6b323293a6461cf95cad605958fd0961f2397acf`). The accompanying licence files are supplied separately here. See [weight hashes](../../docs/third-party.md#model-fingerprints) and the [RapidOCR model notice](rapidocr_onnxruntime/NOTICE.txt). Standalone fonts and dictionaries referenced by remote registries are outside these model grants and are not included.

For upgrades, compare the package contents, notices and model hashes with the matching upstream wheel and registry.
