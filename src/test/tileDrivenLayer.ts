import { mat4 } from 'gl-matrix'
import TileManager from '../core/tile_manager'
import TileSource from '../core/tile_source'
import { createShader } from '../util/glLib'
import ezstore from '../core/store'
import plane from '../util/plane'
import terrainMeshShader from '../shaders/terrainMesh.wgsl?raw'
import terrainMeshLineShader from '../shaders/terrainMeshLine.wgsl?raw'
import showMeshShader from '../shaders/show.wgsl?raw'
export class TileDrivenLayer implements mapboxgl.CustomLayerInterface {
    id: string
    type: 'custom' = 'custom'
    renderingMode: '3d' = '3d'
    map!: mapboxgl.Map
    ready: boolean = false

    // Tile resources
    tileManager: TileManager
    tileSource: TileSource

    // WebGL resources
    private gl: WebGL2RenderingContext | null = null
    private program: WebGLProgram | null = null
    private uMatrix: WebGLUniformLocation | null = null

    ////
    // WebGPU resources
    ////

    // GPU config
    private gpuOverlay: HTMLCanvasElement | null = null
    private gpuContext: GPUCanvasContext | null = null
    private gpuDevice: GPUDevice | null = null

    // GPU pipeline
    private terrainPipeline: GPURenderPipeline | null = null
    private terrainLinePipeline: GPURenderPipeline | null = null
    private showPipeline: GPURenderPipeline | null = null

    // GPU buffer
    private indexBuffer: GPUBuffer | null = null
    private lineIndexBuffer: GPUBuffer | null = null
    private elevationRangeBuffer: GPUBuffer | null = null

    // GPU bind group
    private terrainMeshRenderGroup: GPUBindGroup | null = null
    private terrainLineRenderGroup: GPUBindGroup | null = null
    private showRenderGroup: GPUBindGroup | null = null

    // Render resources
    private indexCount: number = 0
    private sectorSize: number = 32
    private terrainTexture: GPUTexture | null = null
    private depthTexture: GPUTexture | null = null
    private paletteTexture: GPUTexture | null = null
    private elevationRange = [-10.06899999999999, 0.3745]

    // TextLayer resources
    constructor(id: string, tileManager: TileManager) {
        this.id = id
        this.type = 'custom'
        this.renderingMode = '3d'

        tileManager.addSource({
            id: 'terrainRGB',
            type: 'raster',
            url: '/TTB/v0/terrain-rgb/{z}/{x}/{y}.png',
            tileSize: 512
        })
        this.tileManager = tileManager
        this.tileSource = tileManager.getSource('terrainRGB')!
    }

    resizeCanvas() {
        if (!this.gpuOverlay) return;

        const mapContainer = this.map.getContainer();
        const rect = mapContainer.getBoundingClientRect();

        // 设置 canvas 内部像素尺寸
        this.gpuOverlay.width = rect.width * window.devicePixelRatio;
        this.gpuOverlay.height = rect.height * window.devicePixelRatio;
    }

    async onAdd(map: mapboxgl.Map, gl: WebGL2RenderingContext) {
        this.gl = gl
        this.map = map

        this.program = await createShader(gl, '/shader/raster_tile_show.glsl')

        this.ready = true
        // this.uMatrix = gl.getUniformLocation(this.program, 'uMatrix')


        const mapContainer = map.getContainer();
        const overlay = document.createElement("canvas");
        overlay.style.position = "absolute";
        overlay.style.top = "0";
        overlay.style.left = "0";
        overlay.style.pointerEvents = "none"; // 不挡住地图交互
        overlay.style.zIndex = "100"
        overlay.id = 'gpuCanvas'
        mapContainer.appendChild(overlay);
        this.gpuOverlay = overlay
        this.resizeCanvas()

        this.map.addSource('canvas-source', {
            type: 'canvas',
            canvas: 'gpuCanvas',
            coordinates: [
                [-90, -90],
                [90, -90],
                [90, 90],
                [-90, 90]
            ],
            animate: false
        } as any);

        this.map.addLayer({
            id: 'canvas-layer',
            type: 'raster',
            source: 'canvas-source'
        });


        const device = ezstore.get('gpuDevice') as GPUDevice

        const context = overlay.getContext('webgpu')
        if (!context) return

        const format = navigator.gpu.getPreferredCanvasFormat()

        const devicePixelRatio = window.devicePixelRatio || 1
        overlay.width = overlay.clientWidth * devicePixelRatio
        overlay.height = overlay.clientHeight * devicePixelRatio

        context.configure({
            device,
            format,
            alphaMode: 'premultiplied'  // 开启alpha混合
        })

        // Set pipeline
        this.terrainPipeline = await device.createRenderPipelineAsync({
            label: 'terrain mesh pipeline',
            layout: 'auto',
            vertex: {
                module: device.createShaderModule({
                    code: terrainMeshShader
                }),
                entryPoint: 'vsMain'
            },
            fragment: {
                module: device.createShaderModule({
                    code: terrainMeshShader
                }),
                entryPoint: 'fsMain',
                targets: [{ format: 'rgba16float' }]
            },
            primitive: {
                topology: 'triangle-list',
            },
            depthStencil: {
                format: "depth24plus",
                depthWriteEnabled: true,
                depthCompare: "less",
            },
        })

        this.terrainLinePipeline = await device.createRenderPipelineAsync({
            label: 'terrain line pipeline',
            layout: 'auto',
            vertex: {
                module: device.createShaderModule({
                    code: terrainMeshLineShader
                }),
                entryPoint: 'vsMain'
            },
            fragment: {
                module: device.createShaderModule({
                    code: terrainMeshLineShader
                }),
                entryPoint: 'fsMain',
                targets: [{ format: 'rgba16float' }]
            },
            primitive: {
                topology: 'line-list',
            },
            depthStencil: {
                format: "depth24plus",
                depthWriteEnabled: true,
                depthCompare: "always",
            },
        })

        this.showPipeline = await device.createRenderPipelineAsync({
            label: 'show pipeline',
            layout: 'auto',
            vertex: {
                module: device.createShaderModule({
                    code: showMeshShader
                }),
                entryPoint: 'vsMain'
            },
            fragment: {
                module: device.createShaderModule({
                    code: showMeshShader
                }),
                entryPoint: 'fsMain',
                targets: [{ format: format }]
            },
            primitive: {
                topology: 'triangle-strip',
            }
        })

        // Set buffer
        const { positions, indices } = plane(Math.log2(this.sectorSize))
        const positionArray = new Float32Array(positions)
        const indexArray = new Uint16Array(indices)
        const elevationRangeArray = new Float32Array(this.elevationRange)
        const tileSizeArray = new Uint32Array([this.tileSource.tileSize])

        const lineIndices = [];
        for (let i = 0; i < indices.length; i += 3) {
            const i0 = indices[i];
            const i1 = indices[i + 1];
            const i2 = indices[i + 2];
            lineIndices.push(i0, i1, i1, i2, i2, i0);
        }
        const lineIndexArray = new Uint16Array(lineIndices)


        const uvBuffer = device.createBuffer({
            label: 'uv buffer',
            size: positionArray.byteLength,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
        })

        const tileSizeBuffer = device.createBuffer({
            label: 'tile size buffer',
            size: tileSizeArray.byteLength,
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
        })

        this.indexBuffer = device.createBuffer({
            label: 'index buffer',
            size: indexArray.byteLength,
            usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
        });

        this.lineIndexBuffer = device.createBuffer({
            label: 'line index buffer',
            size: lineIndexArray.byteLength,
            usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
        });

        this.elevationRangeBuffer = device.createBuffer({
            label: 'elevation range buffer',
            size: elevationRangeArray.byteLength,
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
        })

        device.queue.writeBuffer(uvBuffer, 0, positionArray)
        device.queue.writeBuffer(tileSizeBuffer, 0, tileSizeArray)
        device.queue.writeBuffer(this.indexBuffer, 0, indexArray)
        device.queue.writeBuffer(this.lineIndexBuffer, 0, lineIndexArray)
        device.queue.writeBuffer(this.elevationRangeBuffer, 0, elevationRangeArray)

        // Prepare other render resources
        this.terrainTexture = device.createTexture({
            size: [this.gpuOverlay.width, this.gpuOverlay.height],
            format: "rgba16float",
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
        })

        this.depthTexture = device.createTexture({
            size: [this.gpuOverlay.width, this.gpuOverlay.height],
            format: "depth24plus",
            usage: GPUTextureUsage.RENDER_ATTACHMENT,
        });

        const paletteBitmap = await loadImage('/images/palette.png')

        this.paletteTexture = device.createTexture({
            label: 'palette texture',
            format: 'rgba8unorm',
            size: [paletteBitmap.width, paletteBitmap.height],
            usage: GPUTextureUsage.TEXTURE_BINDING |
                GPUTextureUsage.COPY_DST |
                GPUTextureUsage.RENDER_ATTACHMENT,
        });

        device.queue.copyExternalImageToTexture(
            { source: paletteBitmap, flipY: false },
            { texture: this.paletteTexture },
            { width: paletteBitmap.width, height: paletteBitmap.height },
        );

        // Set bind groups
        this.terrainMeshRenderGroup = device.createBindGroup({
            layout: this.terrainPipeline.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: { buffer: uvBuffer } },
                { binding: 1, resource: { buffer: tileSizeBuffer } },
                { binding: 2, resource: this.tileSource.textureAtlas.createView() }
            ]
        })

        // this.terrainLineRenderGroup = device.createBindGroup({
        //     layout: this.terrainLinePipeline.getBindGroupLayout(0),
        //     entries: [{
        //         binding: 0,
        //         resource: {
        //             buffer: uvBuffer
        //         }
        //     }]
        // })

        this.showRenderGroup = device.createBindGroup({
            layout: this.showPipeline.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: device.createSampler({ minFilter: 'linear', magFilter: 'linear' }) },
                { binding: 1, resource: this.terrainTexture.createView() },
                { binding: 2, resource: this.paletteTexture.createView() },
                { binding: 3, resource: { buffer: this.elevationRangeBuffer } }
            ]
        })

        this.gpuContext = context
        this.gpuDevice = device
        this.indexCount = indices.length
    }

    render(_: WebGL2RenderingContext, _matrix: number[]) {

        // if (!this.program || !this.vertexBuffer || !this.indexBuffer) return
        if (!this.ready) {
            this.map.triggerRepaint()
            return
        }

        if (!this.gpuOverlay || !this.gpuDevice || !this.gpuContext || !this.terrainPipeline || !this.terrainLinePipeline || !this.showPipeline || !this.indexBuffer || !this.lineIndexBuffer || !this.terrainTexture || !this.depthTexture) return

        const tiles = this.tileSource.coveringTiles()

        const commandEncoder = this.gpuDevice.createCommandEncoder()
        const terrainRenderPass = commandEncoder.beginRenderPass({
            colorAttachments: [
                {
                    view: this.terrainTexture,
                    clearValue: { r: 0, g: 0, b: 0, a: 0.0 },
                    loadOp: 'clear',
                    storeOp: 'store'
                }
            ],
            depthStencilAttachment: {
                view: this.depthTexture.createView(),
                depthClearValue: 1.0,
                depthLoadOp: "clear",
                depthStoreOp: "store",
            },
        })
        terrainRenderPass.setPipeline(this.terrainPipeline)
        terrainRenderPass.setBindGroup(0, this.terrainMeshRenderGroup)

        // // Render func 1
        // for (let rasterTile of tiles) {
        //     if (rasterTile.status !== "error" && rasterTile.currentTextureIndex !== -1) {
        //         // Create matrix buffer
        //         const posMatrix = rasterTile.tilePosMatrix()
        //         const tMVP = mat4.create()
        //         mat4.multiply(tMVP, this.tileManager.sharingVPMatrix, posMatrix)

        //         const mvpArray = new Float32Array(tMVP)

        //         const mvpBuffer = this.gpuDevice.createBuffer({
        //             size: 4 * 4 * 4,
        //             usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
        //         });
        //         const topLeftBuffer = this.gpuDevice.createBuffer({
        //             size: 2 * 4,
        //             usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
        //         });
        //         const scaleBuffer = this.gpuDevice.createBuffer({
        //             size: 4,
        //             usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
        //         });
        //         const textureIndexBuffer = this.gpuDevice.createBuffer({
        //             size: 4,
        //             usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
        //         });

        //         this.gpuDevice.queue.writeBuffer(mvpBuffer, 0, mvpArray)
        //         this.gpuDevice.queue.writeBuffer(topLeftBuffer, 0, new Float32Array(rasterTile.u_topLeft))
        //         this.gpuDevice.queue.writeBuffer(scaleBuffer, 0, new Float32Array([rasterTile.u_scale]))
        //         this.gpuDevice.queue.writeBuffer(textureIndexBuffer, 0, new Uint32Array([rasterTile.currentTextureIndex]))

        //         // Bind tile render group
        //         const tileRenderGroup = this.gpuDevice.createBindGroup({
        //             layout: this.terrainPipeline.getBindGroupLayout(1),
        //             entries: [
        //                 { binding: 0, resource: { buffer: mvpBuffer } },
        //                 { binding: 1, resource: { buffer: topLeftBuffer } },
        //                 { binding: 2, resource: { buffer: scaleBuffer } },
        //                 { binding: 3, resource: { buffer: textureIndexBuffer } }
        //             ],
        //         });

        //         // Render pass
        //         terrainRenderPass.setBindGroup(1, tileRenderGroup)
        //         terrainRenderPass.setIndexBuffer(this.indexBuffer, "uint16");

        //         terrainRenderPass.drawIndexed(this.indexCount)
        //     }
        // }

        const validTiles = tiles.filter(tile => tile.status !== "error" && tile.currentTextureIndex !== -1)
        const tileCount = validTiles.length;
        const mvpArray = new Float32Array(tileCount * 16);
        const topLeftArray = new Float32Array(tileCount * 2);
        const scaleArray = new Float32Array(tileCount);
        const textureIndexArray = new Uint32Array(tileCount);
        validTiles.forEach((rasterTile, i) => {
            const posMatrix = rasterTile.tilePosMatrix();
            const tMVP = mat4.create();
            mat4.multiply(tMVP, this.tileManager.sharingVPMatrix, posMatrix);

            mvpArray.set(tMVP, i * 16);
            topLeftArray.set(rasterTile.u_topLeft, i * 2);
            scaleArray.set([rasterTile.u_scale], i);
            textureIndexArray.set([rasterTile.currentTextureIndex], i);
        });

        const mvpBuffer = this.gpuDevice.createBuffer({
            size: mvpArray.byteLength,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
        });
        const topLeftBuffer = this.gpuDevice.createBuffer({
            size: topLeftArray.byteLength,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
        });
        const scaleBuffer = this.gpuDevice.createBuffer({
            size: scaleArray.byteLength,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
        });
        const textureIndexBuffer = this.gpuDevice.createBuffer({
            size: textureIndexArray.byteLength,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
        });

        this.gpuDevice.queue.writeBuffer(mvpBuffer, 0, mvpArray)
        this.gpuDevice.queue.writeBuffer(topLeftBuffer, 0, topLeftArray)
        this.gpuDevice.queue.writeBuffer(scaleBuffer, 0, scaleArray)
        this.gpuDevice.queue.writeBuffer(textureIndexBuffer, 0, textureIndexArray)

        // Bind tile render group
        const tileRenderGroup = this.gpuDevice.createBindGroup({
            layout: this.terrainPipeline.getBindGroupLayout(1),
            entries: [
                { binding: 0, resource: { buffer: mvpBuffer } },
                { binding: 1, resource: { buffer: topLeftBuffer } },
                { binding: 2, resource: { buffer: scaleBuffer } },
                { binding: 3, resource: { buffer: textureIndexBuffer } }
            ],
        });

        // Render pass
        terrainRenderPass.setBindGroup(1, tileRenderGroup)
        terrainRenderPass.setIndexBuffer(this.indexBuffer, "uint16");

        terrainRenderPass.drawIndexed(this.indexCount, tileCount)

        // Draw Line
        // terrainRenderPass.setPipeline(this.terrainLinePipeline)
        // terrainRenderPass.setBindGroup(0, this.terrainLineRenderGroup)

        // for (let rasterTile of tiles) {
        //     if (rasterTile.gpuTexture && rasterTile.status !== "error") {
        //         // Create matrix buffer
        //         const posMatrix = rasterTile.tilePosMatrix()
        //         const tMVP = mat4.create()
        //         mat4.multiply(tMVP, this.tileManager.sharingVPMatrix, posMatrix)

        //         const mvpArray = new Float32Array(tMVP)

        //         const mvpBuffer = this.gpuDevice.createBuffer({
        //             size: 4 * 4 * 4,
        //             usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
        //         });
        //         const topLeftBuffer = this.gpuDevice.createBuffer({
        //             size: 2 * 4,
        //             usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
        //         });
        //         const scaleBuffer = this.gpuDevice.createBuffer({
        //             size: 4,
        //             usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
        //         });

        //         this.gpuDevice.queue.writeBuffer(mvpBuffer, 0, mvpArray)
        //         this.gpuDevice.queue.writeBuffer(topLeftBuffer, 0, new Float32Array(rasterTile.u_topLeft))
        //         this.gpuDevice.queue.writeBuffer(scaleBuffer, 0, new Float32Array([rasterTile.u_scale]))

        //         // Bind tile render group
        //         const tileRenderGroup = this.gpuDevice.createBindGroup({
        //             layout: this.terrainLinePipeline.getBindGroupLayout(1),
        //             entries: [{
        //                 binding: 0,
        //                 resource: {
        //                     buffer: mvpBuffer
        //                 }
        //             }, {
        //                 binding: 1,
        //                 resource: {
        //                     buffer: topLeftBuffer
        //                 }
        //             }, {
        //                 binding: 2,
        //                 resource: {
        //                     buffer: scaleBuffer
        //                 }
        //             }, {
        //                 binding: 3,
        //                 resource: rasterTile.gpuTexture.createView()
        //             }],
        //         });

        //         // Render pass
        //         terrainRenderPass.setBindGroup(1, tileRenderGroup)
        //         terrainRenderPass.setIndexBuffer(this.lineIndexBuffer, "uint16");

        //         terrainRenderPass.drawIndexed(this.indexCount / 3 * 6)
        //     }
        // }

        terrainRenderPass.end()

        // Render func 2
        // const tileCount = tiles.length;
        // const mvpArray = new Float32Array(tileCount * 16);

        // const arrayTexture = this.gpuDevice.createTexture({
        //     size: [512, 512, tileCount],  // 第三个维是 layer 数
        //     format: 'rgba8unorm',
        //     usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT
        // });

        // tiles.forEach((rasterTile, i) => {
        //     if (rasterTile.gpuTexture && rasterTile.status !== 'error') {
        //         const posMatrix = rasterTile.tilePosMatrix();
        //         const tMVP = mat4.create();
        //         mat4.multiply(tMVP, this.tileManager.sharingVPMatrix, posMatrix);

        //         mvpArray.set(tMVP, i * 16);
        //         this.gpuDevice?.queue.copyExternalImageToTexture({
        //             source: rasterTile.bitmap!,
        //         }, {
        //             texture: arrayTexture,
        //             origin: [0, 0, i]  // 第三维是层索引
        //         },
        //             [rasterTile.width, rasterTile.height, 1]
        //         )
        //     }
        // });

        // const mvpBuffer = this.gpuDevice.createBuffer({
        //     size: mvpArray.byteLength,
        //     usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
        // });
        // this.gpuDevice.queue.writeBuffer(mvpBuffer, 0, mvpArray);

        // const tileRenderGroup = this.gpuDevice.createBindGroup({
        //     layout: this.terrainPipeline.getBindGroupLayout(1),
        //     entries: [
        //         {
        //             binding: 0,
        //             resource: { buffer: mvpBuffer }
        //         },
        //         {
        //             binding: 1,
        //             resource: arrayTexture.createView({
        //                 dimension: '2d-array',
        //                 arrayLayerCount: tileCount
        //             })
        //         }
        //     ]
        // });

        // // Render pass
        // terrainRenderPass.setBindGroup(1, tileRenderGroup);
        // terrainRenderPass.setIndexBuffer(this.indexBuffer, "uint16");
        // terrainRenderPass.drawIndexed(this.indexCount, tileCount);
        // terrainRenderPass.setPipeline(this.terrainPipeline)
        // terrainRenderPass.setBindGroup(0, this.terrainMeshRenderGroup)
        // terrainRenderPass.end()


        const showRenderPass = commandEncoder.beginRenderPass({
            colorAttachments: [
                {
                    view: this.gpuContext.getCurrentTexture().createView(),
                    clearValue: { r: 0, g: 0, b: 0, a: 0.0 },
                    loadOp: 'clear',
                    storeOp: 'store'
                }
            ]
        })

        showRenderPass.setPipeline(this.showPipeline)
        showRenderPass.setBindGroup(0, this.showRenderGroup)
        showRenderPass.draw(4)
        showRenderPass.end()

        this.gpuDevice.queue.submit([commandEncoder.finish()])
    }
}

function debounce<T extends (...args: any) => any>(fn: T, delay: number) {
    let timer: ReturnType<typeof setTimeout> | null = null
    return function (this: ThisParameterType<T>, ...args: Parameters<T>) {
        if (timer) clearTimeout(timer)
        timer = setTimeout(() => {
            fn.apply(this, args)
        }, delay)
    }
}

async function loadImage(url: string) {
    try {
        const response = await fetch(url)
        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`)
        }
        const blob = await response.blob()
        const imageBitmap = await createImageBitmap(blob, { imageOrientation: "flipY", premultiplyAlpha: "none", colorSpaceConversion: "default" })
        return imageBitmap

    } catch (error) {
        console.error(`Error loading image (url: ${url})`, error)
        throw error
    }
}