# Licenses

This page uses the following work by others.

## Beat This! (model and method)

The file `model/beat_this_final0_w16.onnx` is the Beat This! `final0` checkpoint, converted to ONNX with its weights stored as 16-bit floats. The file `model/melfb.bin` is the mel filterbank of its input spectrogram. The spectrogram, chunking and post-processing code in `js/beatcore.js` follows `beat_this` 1.1.0.

Source: https://github.com/CPJKU/beat_this. Paper: Francesco Foscarin, Jan Schlüter and Gerhard Widmer, "Beat this! Accurate beat tracking without DBN postprocessing," ISMIR 2024.

```
MIT License

Copyright (c) 2024 Institute of Computational Perception, JKU Linz, Austria

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## madmom (bar-tracking DBN)

The bar-tracking step in `js/beatcore.js` is a JavaScript port of madmom's `DBNDownBeatTrackingProcessor` and the state space, transition model, observation model and Viterbi decoder it uses. No madmom model or data files are included.

Source: https://github.com/CPJKU/madmom

```
Copyright (c) 2012-2014 Department of Computational Perception,
Johannes Kepler University, Linz, Austria and Austrian Research Institute for
Artificial Intelligence (OFAI), Vienna, Austria.
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR
ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
(INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND
ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

## ONNX Runtime Web

The files in `vendor/` are from the npm package `onnxruntime-web` 1.31.1, which is published under the MIT license. Copyright (c) Microsoft Corporation. Source: https://github.com/microsoft/onnxruntime

## Sample song

`audio/stars-collide-excerpt.mp3` is a 33-second excerpt of "Stars Collide" by Josh Woodward, from the album *Breadcrumbs* (2009). Free download: https://www.joshwoodward.com/. Licensed under CC BY 3.0: https://creativecommons.org/licenses/by/3.0/
