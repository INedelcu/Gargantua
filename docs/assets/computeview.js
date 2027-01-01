/* computeview.js: a FragView (see fragview.js) that also runs compute shaders before each picture. For lessons that count
   light rays or keep a simulation in memory (G7, G9).

   var v = new CompView(hostDiv, {
     ... everything that FragView takes ...
     buffers: [{ name: 'counts', count: 1024 * 512, type: 'u32', atomic: true }],   // atomic: only in the compute shader
     compute: '@compute @workgroup_size(16, 16) fn shoot(...) { ... }',              // sees u and the buffers
     steps: [{ entry: 'shoot', groups: [128, 128, 1] }],                             // these run in order, every frame
     passes: 100,                                                                   // stop after so many frames, 0: never
     keep: true,                                                                    // false: buffers start at 0 every frame
                                                                                    // from: ['sweeps', 3] skips a step while v.sweeps < 3
     substeps: 4,                                                                   // run the steps so often per frame
     onStep: fn                                                                     // fn(view) before each of them
   });
   v.hold = true;               // draw without running the steps (chapter H)
   v.recount();                 // empty the buffers and start again
   v.read('counts', fn);        // fn(typed array), a moment later
   v.load('places', array);     // puts a Float32Array into a buffer, at the start of every recount (G9)
   In the shaders, u.turns is the number of this frame since the last recount. shade() can read the buffers. */

function CompView(host, opts) {
  var names = (opts.uniforms || []).slice();
  names.push('turns');
  var values = {};
  var k;
  for (k in opts.values) {
    if (Object.prototype.hasOwnProperty.call(opts.values, k)) {
      values[k] = opts.values[k];
    }
  }
  values.turns = 0;
  var own = {};
  for (k in opts) {
    if (Object.prototype.hasOwnProperty.call(opts, k)) {
      own[k] = opts[k];
    }
  }
  own.uniforms = names;
  own.values = values;
  own.code = cvBuffers(opts.buffers, false) + '\n' + opts.code;
  this.computeCode = cvBuffers(opts.buffers, true) + '\n' + opts.compute;
  this.emptyFirst = true;
  this.passes = 0;
  this.loads = {};
  FragView.call(this, host, own);
}

CompView.prototype = Object.create(FragView.prototype);
CompView.prototype.constructor = CompView;

function cvBuffers(list, write) {
  var s = '';
  var i;
  for (i = 0; i < list.length; i++) {
    var type = write && list[i].atomic ? 'atomic<' + list[i].type + '>' : list[i].type;
    s += '@group(0) @binding(' + (i + 1) + ') var<storage, ' + (write ? 'read_write' : 'read') + '> ' + list[i].name + ': array<' + type + '>;\n';
  }
  return s;
}

function cvStride(type) {
  switch (type) {
    case 'vec2f': {
      return 8;
    }
    case 'vec4f': {
      return 16;
    }
    default: {
      return 4;
    }
  }
}

CompView.prototype.initGpu = function cvInitGpu() {
  if (this.gpu) {
    return;
  }
  var device = FV.device;
  var ctx = this.canvas.getContext('webgpu');
  ctx.configure({ device: device, format: FV.format, alphaMode: 'opaque' });
  var code = this.shaderCode();
  var mod = device.createShaderModule({ code: code });
  var head = code.slice(0, code.indexOf('@group(0) @binding(0)'));
  var comp = device.createShaderModule({ code: head + '@group(0) @binding(0) var<uniform> u: U;\n' + FV_LIB + '\n' + this.computeCode });
  this.size = 24 + this.names.length;
  while (this.size % 4 !== 0) {
    this.size++;
  }
  var list = this.opts.buffers;
  var both = GPUShaderStage.FRAGMENT;
  var drawEntries = [{ binding: 0, visibility: both, buffer: { type: 'uniform' } }];
  var compEntries = [{ binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } }];
  var g = {
    ctx: ctx,
    ubuf: device.createBuffer({ size: this.size * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
    sbuf: device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
    data: {},
    kernels: []
  };
  var res = [{ binding: 0, resource: { buffer: g.ubuf } }];
  var i;
  for (i = 0; i < list.length; i++) {
    g.data[list[i].name] = device.createBuffer({
      size: list[i].count * cvStride(list[i].type), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC
    });
    res.push({ binding: i + 1, resource: { buffer: g.data[list[i].name] } });
    drawEntries.push({ binding: i + 1, visibility: both, buffer: { type: 'read-only-storage' } });
    compEntries.push({ binding: i + 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } });
  }
  var drawLayout = device.createBindGroupLayout({ entries: drawEntries });
  var compLayout = device.createBindGroupLayout({ entries: compEntries });
  var blend = {
    color: { srcFactor: 'constant', dstFactor: 'one-minus-constant', operation: 'add' },
    alpha: { srcFactor: 'one', dstFactor: 'zero', operation: 'add' }
  };
  g.pipe = device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [drawLayout] }), vertex: { module: mod, entryPoint: 'vs' },
    fragment: { module: mod, entryPoint: 'fs', targets: [{ format: 'rgba16float', blend: blend }] },
    primitive: { topology: 'triangle-list' }
  });
  g.bind = device.createBindGroup({ layout: drawLayout, entries: res });
  g.compBind = device.createBindGroup({ layout: compLayout, entries: res });
  var made = {};
  for (i = 0; i < this.opts.steps.length; i++) {
    var entry = this.opts.steps[i].entry;
    if (!made[entry]) {
      made[entry] = device.createComputePipeline({
        layout: device.createPipelineLayout({ bindGroupLayouts: [compLayout] }), compute: { module: comp, entryPoint: entry }
      });
    }
    g.kernels.push(made[entry]);
  }
  this.gpu = g;
  this.makeTarget();
  this.restart();
};

CompView.prototype.recount = function cvRecount() {
  this.emptyFirst = true;
  this.restart();
};

CompView.prototype.load = function cvLoad(name, array) {
  this.loads[name] = array;
  this.recount();
};

CompView.prototype.compute = function cvCompute() {
  var g = this.gpu;
  var enc = FV.device.createCommandEncoder();
  var i;
  if (this.emptyFirst || this.opts.keep === false) {
    for (i in g.data) {
      if (Object.prototype.hasOwnProperty.call(g.data, i)) {
        enc.clearBuffer(g.data[i]);
      }
    }
    this.emptyFirst = false;
    this.passes = 0;
    FV.device.queue.submit([enc.finish()]);
    enc = FV.device.createCommandEncoder();
    for (i in this.loads) {
      if (Object.prototype.hasOwnProperty.call(this.loads, i)) {
        FV.device.queue.writeBuffer(g.data[i], 0, this.loads[i]);
      }
    }
  }
  var often = this.opts.substeps || 1;
  var k;
  for (k = 0; k < often; k++) {
    this.runSteps(enc);
    enc = FV.device.createCommandEncoder();
  }
};

// All steps once, with the numbers of this moment.
CompView.prototype.runSteps = function cvRunSteps(enc) {
  var g = this.gpu;
  var i;
  if (this.opts.onStep) {
    this.opts.onStep(this);
  }
  this.v.turns = this.passes;
  this.writeUniforms();
  var pass = enc.beginComputePass();
  for (i = 0; i < g.kernels.length; i++) {
    var step = this.opts.steps[i];
    if (step.from && this.v[step.from[0]] < step.from[1]) {
      continue;
    }
    var n = step.groups;
    pass.setPipeline(g.kernels[i]);
    pass.setBindGroup(0, g.compBind);
    pass.dispatchWorkgroups(n[0], n[1], n[2]);
  }
  pass.end();
  FV.device.queue.submit([enc.finish()]);
  this.passes++;
};

// The same numbers that FragView writes for the picture.
CompView.prototype.writeUniforms = function cvWriteUniforms() {
  var d = new Float32Array(this.size);
  var base = [this.W, this.H, this.time, this.count, Math.tan(this.cam.fov * Math.PI / 360), this.W / this.H];
  var B = this.basis();
  var vecs = [B.pos, B.right, B.up, B.fwd];
  var i;
  for (i = 0; i < base.length; i++) {
    d[i] = base[i];
  }
  for (i = 0; i < 4; i++) {
    d.set(vecs[i], 8 + i * 4);
  }
  for (i = 0; i < this.names.length; i++) {
    d[24 + i] = this.v[this.names[i]];
  }
  FV.device.queue.writeBuffer(this.gpu.ubuf, 0, d);
};

CompView.prototype.render = function cvRender() {
  var limit = this.opts.passes || 0;
  if (this.emptyFirst || (!this.hold && (limit === 0 || this.passes < limit))) {
    this.compute();
  }
  FragView.prototype.render.call(this);
  if (limit > 0 && this.passes < limit) {
    this.requestDraw();
  }
};

CompView.prototype.read = function cvRead(name, fn) {
  if (!this.gpu) {
    return;
  }
  var src = this.gpu.data[name];
  var copy = FV.device.createBuffer({ size: src.size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  var enc = FV.device.createCommandEncoder();
  enc.copyBufferToBuffer(src, 0, copy, 0, src.size);
  FV.device.queue.submit([enc.finish()]);
  var type = 'f32';
  var i;
  for (i = 0; i < this.opts.buffers.length; i++) {
    if (this.opts.buffers[i].name === name) {
      type = this.opts.buffers[i].type;
    }
  }
  function done() {
    var bytes = copy.getMappedRange().slice(0);
    copy.destroy();
    fn(type === 'u32' ? new Uint32Array(bytes) : new Float32Array(bytes));
  }
  copy.mapAsync(GPUMapMode.READ).then(done);
};
