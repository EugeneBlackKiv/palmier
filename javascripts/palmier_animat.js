import { mat4 } from 'https://wgpu-matrix.org/dist/3.x/wgpu-matrix.module.js'

export class PalmierAnimat extends HTMLElement {
  constructor() {
    super()
    this.attachShadow({ mode: 'open' })
    this.shadowRoot.innerHTML = `
    <canvas width="804" height="804" id="gpu-canvas"></canvas>
    `
  }

  connectedCallback() {
    this.main()
  }

  async createTextureFromURL(device, url) {
    const response = await fetch(url)
    const blob = await response.blob()
    const source = await createImageBitmap(blob)
    const texture = device.createTexture({
      size: [source.width, source.height],
      format: 'rgba8unorm',
      usage:
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.COPY_DST |
        GPUTextureUsage.RENDER_ATTACHMENT,
    })
    device.queue.copyExternalImageToTexture({ source }, { texture }, [
      source.width,
      source.height,
    ])
    return texture
  }

  createGrid(size) {
    const vertices = []
    const indices = []
    for (let y = 0; y <= size; y++) {
      for (let x = 0; x <= size; x++) {
        const posX = (x / size) * 2 - 1
        const posY = (y / size) * 2 - 1
        const u = x / size
        const v = 1 - y / size
        vertices.push(posX, posY, u, v)
      }
    }
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const row1 = y * (size + 1)
        const row2 = (y + 1) * (size + 1)
        indices.push(row1 + x, row1 + x + 1, row2 + x)
        indices.push(row1 + x + 1, row2 + x + 1, row2 + x)
      }
    }
    return {
      vertices: new Float32Array(vertices),
      indices: new Uint16Array(indices),
    }
  }

  async main() {
    const canvas = this.shadowRoot.getElementById('gpu-canvas')
    const adapter = await navigator.gpu.requestAdapter()
    const device = await adapter.requestDevice()
    const context = canvas.getContext('webgpu')
    const format = navigator.gpu.getPreferredCanvasFormat()
    context.configure({ device, format, alphaMode: 'premultiplied' })

    const leafTexture = await this.createTextureFromURL(
      device,
      './images/palm.webp'
    )
    const maskTexture = await this.createTextureFromURL(
      device,
      './images/palm-mask.webp'
    )
    const maskTexture2 = await this.createTextureFromURL(
      device,
      './images/palm-mask-large.webp'
    )

    const maskTexture3 = await this.createTextureFromURL(
      device,
      './images/palm-mask-leaf.webp'
    )

    const sampler = device.createSampler({
      magFilter: 'linear',
      minFilter: 'linear',
    })
    const grid = this.createGrid(120) // Redus puțin pentru performanță, dar încă dens

    const shaderModule = device.createShaderModule({
      code: `
        struct Uniforms { projectionMatrix: mat4x4<f32>, time: f32 };
        @group(0) @binding(0) var<uniform> u: Uniforms;
        @group(0) @binding(1) var s: sampler;
        @group(0) @binding(2) var t_color: texture_2d<f32>;
        @group(0) @binding(3) var t_mask1: texture_2d<f32>; // Nume corectat aici
        @group(0) @binding(4) var t_mask2: texture_2d<f32>;
        @group(0) @binding(5) var t_mask3: texture_2d<f32>;

        struct VertexOutput {
            @builtin(position) position: vec4<f32>,
            @location(0) uv: vec2<f32>
        };
        
        @vertex
          fn vs_main(@location(0) pos: vec2<f32>, @location(1) uv: vec2<f32>) -> VertexOutput {
              var out: VertexOutput;
              
              let m1 = textureSampleLevel(t_mask1, s, uv, 0.0).r;
              let m2 = textureSampleLevel(t_mask2, s, uv, 0.0).r;
              let m3 = textureSampleLevel(t_mask3, s, uv, 0.0).r;
              
              let t = u.time;
          

               let frecventa2 = 0.2; // Crește valoarea pentru mișcări mai rapide (ex: de la 2.5 la 6.0)
               let amplitudine2 = 0.1; // Scade valoarea pentru mișcări mai mici (ex: de la 0.2 la 0.05)
               let wind_large = sin(u.time * frecventa2 + pos.y * 1.2) * amplitudine2 * m2;

              
               let frecventa3 = 3.0; // Crește valoarea pentru mișcări mai rapide (ex: de la 2.5 la 6.0)
               let amplitudine3 = 0.01; // Scade valoarea pentru mișcări mai mici (ex: de la 0.2 la 0.05)
               let wind_small = sin(u.time * frecventa3 + pos.y * 1.2) * amplitudine3 * m1;
              
              // Adăugăm o "rafală" ocazională (Gust)
              // Sinusul ridicat la putere mare creează vârfuri ascuțite urmate de pauze lungi
              let gust = pow(sin(t * 0.5) * 0.9 + 0.5, 3.0) * 0.04 * m2;
              
              let total_wind_x = wind_large + wind_small;// + gust;
              
              // Pentru a misca doar citeva frunze
               let frecventa4 = 1.8; // Crește valoarea pentru mișcări mai rapide (ex: de la 2.5 la 6.0)
               let amplitudine4 = 0.02; // Scade valoarea pentru mișcări mai mici (ex: de la 0.2 la 0.05)
               let wind_leaf = sin(u.time * frecventa4 + pos.y * 1.2) * amplitudine4 * m3;
          
              // Frunza se mișcă mult pe verticală și puțin pe orizontală
              let leaf_offset_x = wind_leaf * 0.3;
              let leaf_offset_y = wind_leaf;
              
            // 3. Compunem poziția finală adunând toate deplasările la poziția inițială (pos)
              let final_x = pos.x + total_wind_x + leaf_offset_x;
              let final_y = pos.y + leaf_offset_y ;
              
           
              let animated_pos = vec4<f32>(final_x, final_y, 0.0, 1.0);
              
              out.position = u.projectionMatrix  * animated_pos;
              out.uv = uv;
              return out;
          }
        


        @fragment
        fn fs_main(input: VertexOutput) -> @location(0) vec4<f32> {
            return textureSample(t_color, s, input.uv);
        }
      `,
    })

    const vBuffer = device.createBuffer({
      size: grid.vertices.byteLength,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
      mappedAtCreation: true,
    })
    new Float32Array(vBuffer.getMappedRange()).set(grid.vertices)
    vBuffer.unmap()

    const iBuffer = device.createBuffer({
      size: grid.indices.byteLength,
      usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
      mappedAtCreation: true,
    })
    new Uint16Array(iBuffer.getMappedRange()).set(grid.indices)
    iBuffer.unmap()

    const uBuffer = device.createBuffer({
      size: 96,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    })
    const projectionMatrix = mat4.ortho(-1, 1, -1, 1, -1, 1)

    const pipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: {
        module: shaderModule,
        entryPoint: 'vs_main',
        buffers: [
          {
            arrayStride: 16,
            attributes: [
              { shaderLocation: 0, offset: 0, format: 'float32x2' },
              { shaderLocation: 1, offset: 8, format: 'float32x2' },
            ],
          },
        ],
      },
      fragment: {
        module: shaderModule,
        entryPoint: 'fs_main',
        targets: [
          {
            format,
            blend: {
              color: {
                srcFactor: 'src-alpha',
                dstFactor: 'one-minus-src-alpha',
                operation: 'add',
              },
              alpha: {
                srcFactor: 'one',
                dstFactor: 'one-minus-src-alpha',
                operation: 'add',
              },
            },
          },
        ],
      },
      primitive: { topology: 'triangle-list' },
    })

    const bindGroup = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: uBuffer } },
        { binding: 1, resource: sampler },
        { binding: 2, resource: leafTexture.createView() },
        { binding: 3, resource: maskTexture.createView() },
        { binding: 4, resource: maskTexture2.createView() },
        { binding: 5, resource: maskTexture3.createView() },
      ],
    })

    function render(time) {
      device.queue.writeBuffer(uBuffer, 0, projectionMatrix)
      device.queue.writeBuffer(uBuffer, 64, new Float32Array([time / 1000]))
      const encoder = device.createCommandEncoder()
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: context.getCurrentTexture().createView(),
            clearValue: { r: 0, g: 0, b: 0, a: 0 },
            loadOp: 'clear',
            storeOp: 'store',
          },
        ],
      })
      pass.setPipeline(pipeline)
      pass.setBindGroup(0, bindGroup)
      pass.setVertexBuffer(0, vBuffer)
      pass.setIndexBuffer(iBuffer, 'uint16')
      pass.drawIndexed(grid.indices.length)
      pass.end()
      device.queue.submit([encoder.finish()])
      requestAnimationFrame(render)
    }
    render(0)
  }
}
customElements.define('palmier-animat', PalmierAnimat)
