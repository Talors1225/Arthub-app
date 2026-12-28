import { throwIfAborted } from './abort.mjs?v=20261125-r19';

export const VIDEO_FPS = 30;
export const VIDEO_LIMIT = 60;

function verifyVideoTrack(blob) {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    const url = URL.createObjectURL(blob);
    const error = new Error('文件没有可播放的画面，请试试标准画质');
    const finish = failure => {
      clearTimeout(timer);
      video.onloadedmetadata = video.onerror = null;
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
      if (failure) reject(failure);
      else resolve();
    };
    const timer = setTimeout(() => finish(error), 5000);
    video.preload = 'metadata';
    video.onloadedmetadata = () => finish(video.videoWidth && video.videoHeight ? null : error);
    video.onerror = () => finish(error);
    video.src = url;
  });
}

function compositeSurface(K, source, background) {
  const output = document.createElement('canvas');
  output.width = source.width;
  output.height = source.height;
  const context = output.getContext('2d', { alpha: false });
  if (!context) throw new Error('无法创建视频画布');
  const paint = () => {
    K.paintExportBackground(context, output.width, output.height, background);
    context.drawImage(source, 0, 0);
  };
  const release = () => { output.width = output.height = 1; };
  return { canvas: output, paint, release };
}

export async function startVideoCapture(K, source, quality, background, audioTrack, signal, sourceHasBackground, skipped = []) {
  let composite;
  if (window.VideoEncoder && window.VideoFrame && (!audioTrack || window.AudioEncoder)) {
    try {
      throwIfAborted(signal);
      const codec = await import('../../common/vendor/mediabunny-1.61.0.esm.js');
      // A solid WebGL background lets the encoder sample the rendered canvas directly.
      const surface = sourceHasBackground ? { canvas: source } : (composite = compositeSurface(K, source, background));
      const recording = await encodeLiveFrames(K, codec, surface, quality, audioTrack, signal, skipped);
      if (recording) return recording;
    } catch (error) {
      if (!signal.aborted) console.warn('逐帧录制不可用，尝试浏览器录制', error);
    }
  }
  try {
    throwIfAborted(signal);
    const manualError = K.manualVideoCodecError(quality);
    if (manualError) throw K.codecFailure(quality,source);
    composite ??= compositeSurface(K, source, background);
    composite.paint();
    return recordCanvasStream(K, composite, quality, audioTrack, skipped);
  } catch (error) {
    composite?.release();
    throw error;
  }
}

async function encodeLiveFrames(K, codec, surface, quality, audioTrack, signal, skipped) {
  const { canvas, paint } = surface;
  const fps = quality.id === 'custom' ? quality.videoFps : VIDEO_FPS;
  const audioSettings = audioTrack?.getSettings();
  const {makeSdrReader,createSdrPacketPolicy}=await import('../../common/video-sdr.mjs');
  const format=await K.selectCanvasEncoding({canvas,quality,signal,frameRate:fps,latencyMode:'realtime',audioSettings,skippedCodecs:skipped},codec);
  if(format){
    const audioCodec=format.container==='mp4'?'aac':'opus';
    const bitrate=new codec.Quality({bitrate:quality.videoBitrate,bitrateMode:format.bitrateMode});
    throwIfAborted(signal);
    const output = new codec.Output({
      format: format.container === 'mp4' ? new codec.Mp4OutputFormat({ fastStart: 'in-memory' }) : new codec.WebMOutputFormat(),
      target: new codec.BufferTarget(),
    });
    let read;
    try {
      read=makeSdrReader(canvas,codec.VideoSample);
      const colorPolicy = createSdrPacketPolicy();
      const video = new codec.VideoSampleSource({ codec: format.codec, quality: bitrate, latencyMode: 'realtime', hardwareAcceleration:format.hardwareAcceleration, fullCodecString:format.fullCodecString, onEncodedPacket:colorPolicy.handle });
      const audio = audioTrack ? new codec.MediaStreamAudioTrackSource(audioTrack, { codec: audioCodec, bitrate: 128000 }) : null;
      output.addVideoTrack(video,{frameRate:fps});
      if (audio) output.addAudioTrack(audio);
      const audioError = audio?.errorPromise;
      const wait = task => K.awaitExportTask(audioError ? Promise.race([task, audioError]) : task, signal);
      await wait(output.start());
      paint?.();
      const first = read(0,1/fps);
      try { await wait(video.add(first, { keyFrame: true })); }
      finally { first.close(); }
      return liveEncoderSession(output, video, audioError, audio, format, surface, performance.now(), read, fps, colorPolicy);
    } catch (error) {
      read?.close();
      await output.cancel().catch(() => {});
      throwIfAborted(signal);
      console.warn('录制编码器不可用', format.codec, error);
    }
  }
  return null;
}

function liveEncoderSession(output, video, audioError, audio, format, surface, started, read, fps, colorPolicy) {
  const { canvas, paint, release } = surface;
  let stopping = false, pending, frameError, previous = 0, lastKeyFrame = 0;
  const interval = 1 / fps, sampleSlack = .002;
  let nextSample = interval;
  // Absorb brief encoder stalls while bounding the memory held by pending frames.
  const maxQueued = Math.max(1, Math.min(8, Math.floor(64 * 1024 * 1024 / (canvas.width * canvas.height * 4))));
  const queue = [];
  let resolve, reject;
  const result = new Promise((accept, fail) => { resolve = accept; reject = fail; });
  const clearQueue = () => { for (const sample of queue.splice(0)) sample.close(); };
  const stop = (save, error) => {
    if (stopping) return;
    stopping = true;
    if (!save) clearQueue();
    void (async () => {
      try {
        audio?.close();
        await pending;
        if (error || frameError) throw error || frameError;
        if (!save) {
          await output.cancel();
          resolve(null);
          return;
        }
        await output.finalize();
        colorPolicy.check();
        const blob = new Blob([output.target.buffer], { type: 'video/' + format.container });
        await verifyVideoTrack(blob);
        resolve({ blob, extension: format.extension, mode: format.bitrateMode, codecName: format.codec });
      } catch (failure) {
        await output.cancel().catch(() => {});
        reject(failure);
      } finally {
        clearQueue();
        read.close();
        release?.();
      }
    })();
  };
  const drain = async () => {
    while (queue.length) {
      const sample = queue.shift();
      const keyFrame = Math.floor(sample.timestamp / 2);
      try {
        await video.add(sample, { keyFrame: keyFrame > lastKeyFrame });
        lastKeyFrame = keyFrame;
      } finally { sample.close(); }
    }
  };
  const failFrame = error => {
    frameError = error;
    stop(false, error);
  };
  audioError?.catch(error => stop(false, error));
  return {
    result,
    frame(now, draw) {
      const time = (now - started) / 1000;
      if (stopping || time < nextSample - sampleSlack || time - previous < interval / 2) return;
      nextSample = (Math.floor((time + sampleSlack) / interval) + 1) * interval;
      previous = time;
      try {
        draw();
        paint?.();
        if (queue.length >= maxQueued) queue.shift().close();
        queue.push(read(time,interval));
        if (!pending) pending = drain().catch(failFrame).finally(() => { pending = null; });
      } catch (error) { failFrame(error); }
    },
    stop,
  };
}

function recordCanvasStream(K, surface, quality, audioTrack, skipped) {
  const fps = quality.id === 'custom' ? quality.videoFps : VIDEO_FPS;
  const { canvas: output, paint } = surface;
  if (!output.captureStream || !window.MediaRecorder) throw new Error('当前浏览器不支持录制互动视频');
  const mimeTypes = K.videoExportFormats().filter(f => f.extension==='mp4' && K.allowRecorderFormat(f.mimeType, skipped)).map(format => {
    if (!audioTrack || !format.mimeType.includes(';codecs=')) return format.mimeType;
    return format.mimeType + (format.extension === 'mp4' ? ',mp4a.40.2' : ',opus');
  });
  if(!mimeTypes.length)throw new Error('当前浏览器无法录制 MP4，请选择其他设置或浏览器。');
  let stream = output.captureStream(0);
  let track = stream.getVideoTracks()[0];
  if (!track?.requestFrame) {
    for (const oldTrack of stream.getTracks()) oldTrack.stop();
    stream = output.captureStream(fps);
    track = stream.getVideoTracks()[0];
  }
  if (!track) throw new Error('无法读取立绘画面');
  const paintFrame = () => {
    paint();
    track.requestFrame?.();
  };

  let recorder, lastError;
  const release = () => {
    track.stop();
    surface.release();
  };
  try {
    if (audioTrack) stream.addTrack(audioTrack);
    for (const mimeType of mimeTypes) {
      if (!MediaRecorder.isTypeSupported(mimeType)) continue;
      try {
        const candidate = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: quality.videoBitrate });
        candidate.start(1000);
        recorder = candidate;
        break;
      } catch (error) { lastError = error; }
    }
    if (!recorder) throw lastError || new Error('没有可用的视频编码器');
  } catch (error) {
    release();
    throw error;
  }

  const chunks = [];
  let keep = true, stopping = false, settled = false, stopTimer;
  let finish;
  const result = new Promise((resolve, reject) => {
    finish = error => {
      if (settled) return;
      settled = true;
      clearTimeout(stopTimer);
      recorder.ondataavailable = recorder.onerror = recorder.onstop = null;
      release();
      if (error) reject(error);
      else if (!keep) resolve(null);
      else {
        const type = recorder.mimeType || chunks[0]?.type;
        const blob = new Blob(chunks, { type });
        if (blob.size) {
          const extension = blob.type.startsWith('video/mp4') ? 'mp4' : 'webm';
          verifyVideoTrack(blob).then(() => resolve({ blob, extension }), reject);
        } else reject(new Error('没有录到画面，请录制一小段再保存'));
      }
    };
    recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
    recorder.onstop = () => finish();
    recorder.onerror = event => finish(event.error || new Error('视频编码失败'));
  });

  let nextFrame = 0;
  return {
    result,
    frame(now, draw) {
      if (stopping || settled || now < nextFrame - 1) return;
      nextFrame = now + 1000 / fps;
      draw();
      paintFrame();
    },
    stop(save) {
      if (stopping || settled) return;
      stopping = true;
      keep = save;
      stopTimer = setTimeout(() => finish(new Error('视频保存超时，请重试')), 8000);
      try { if (recorder.state !== 'inactive') recorder.stop(); }
      catch (error) { finish(error); }
    },
  };
}
