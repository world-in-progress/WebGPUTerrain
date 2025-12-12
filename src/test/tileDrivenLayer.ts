import { mat4 } from 'gl-matrix'
import TileManager from '../core/tile_manager'
import TileSource from '../core/tile_source'
import ezstore from '../core/store'
import plane from '../util/plane'
import { computeTileNeighbors, computeSamplingIndices } from '../core/tile_topology'
import testData from './testData'
import { TimingHelper, NoTimingHelper } from '../util/timingHelper'
import terrainMeshShader from '../shaders/terrainMesh.wgsl?raw'
import terrainMeshLineShader from '../shaders/terrainMeshLine.wgsl?raw'
import MSShader from '../shaders/marchingSquares.wgsl?raw'
import CTComputeShader from '../shaders/contourTracing.compute.wgsl?raw'
import showMeshShader from '../shaders/show.wgsl?raw'
import testComputeShader from '../shaders/test.compute.wgsl?raw'
import testRenderShader from '../shaders/test.render.wgsl?raw'
import testBlockRenderShader from '../shaders/testBlock.render.wgsl?raw'
import testMSRenderShader from '../shaders/testMS.render.wgsl?raw'
import blockFilterShader from '../shaders/blockFilter.compute.wgsl?raw'
import prepareIndirectShader from '../shaders/prepareIndirect.compute.wgsl?raw'

export class TileDrivenLayer implements mapboxgl.CustomLayerInterface {
    id: string
    type: 'custom' = 'custom'
    renderingMode: '3d' = '3d'
    map!: mapboxgl.Map
    ready: boolean = false

    // Tile resources
    tileManager: TileManager
    tileSource: TileSource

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
    private MSPipeline: GPURenderPipeline | null = null
    private CTPipeline: GPUComputePipeline | null = null
    private showPipeline: GPURenderPipeline | null = null
    private testMSPipeline: GPURenderPipeline | null = null
    private testBlockPipeline: GPURenderPipeline | null = null
    private blockFilterPipeline: GPUComputePipeline | null = null
    private prepareIndirectPipeline: GPUComputePipeline | null = null

    // GPU buffer
    private indexBuffer: GPUBuffer | null = null
    private lineIndexBuffer: GPUBuffer | null = null
    private elevationRangeBuffer: GPUBuffer | null = null
    private mvpBuffer: GPUBuffer | null = null
    private topLeftBuffer: GPUBuffer | null = null
    private scaleBuffer: GPUBuffer | null = null
    private textureIndexBuffer: GPUBuffer | null = null
    private neighborDataBuffer: GPUBuffer | null = null
    private blockParamsBuffer: GPUBuffer | null = null

    private contourSegmentsBuffer: GPUBuffer | null = null
    private contourMetaBuffer: GPUBuffer | null = null
    private visitedBuffer: GPUBuffer | null = null
    private blockIndexBuffer: GPUBuffer | null = null
    private validBlockIndexBuffer: GPUBuffer | null = null
    private blockIndexStagingBuffer: GPUBuffer | null = null
    private blockCountBuffer: GPUBuffer | null = null
    private blockCountStagingBuffer: GPUBuffer | null = null
    private workgroupDimensionsBuffer: GPUBuffer | null = null
    private workgroupDimensionsStagingBuffer: GPUBuffer | null = null
    private contourSegmentsStagingBuffer: GPUBuffer | null = null
    private contourMetaStagingBuffer: GPUBuffer | null = null

    // GPU bind group
    private terrainMeshRenderGroup: GPUBindGroup | null = null
    private terrainLineRenderGroup: GPUBindGroup | null = null
    private MSRenderGroup: GPUBindGroup | null = null
    private CTComputeGroup: GPUBindGroup | null = null
    private showRenderGroup: GPUBindGroup | null = null
    private testMSRenderGroup: GPUBindGroup | null = null
    private testBlockRenderGroup: GPUBindGroup | null = null
    private blockFilterComputeGroup: GPUBindGroup | null = null
    private prepareIndirectComputeGroup: GPUBindGroup | null = null


    // Render resources
    private indexCount: number = 0
    private sectorSize: number = 32
    private terrainTexture: GPUTexture | null = null
    private depthTexture: GPUTexture | null = null
    private MSResultTexture: GPUTexture | null = null
    private paletteTexture: GPUTexture | null = null
    private elevationRange = [-20.5389251709, 17.6541957855]
    private isoValue = -3

    // Block property
    private blockSize: number = 16
    private blockNumPerRow: number = 0
    private blockNumPerCol: number = 0
    private numBlocks: number = 0

    /////// TEST GPGPU ///////
    private testBGLayout: GPUBindGroupLayout | null = null
    private testPipeline: GPUComputePipeline | null = null
    private stagingBuffer: GPUBuffer | null = null
    private testBufferSize: number = 0
    private timingHelper: TimingHelper | null = null
    private noTimingHelper: NoTimingHelper | null = null
    private showContour: boolean = false

    // Key handler
    private onKeyDown = async (e: KeyboardEvent) => {
        if (e.key === 's') {
            this.exportTerrainTexture().catch(console.error)
        }
        if (e.key === 'c') {
            await this.contourSegmentsStagingBuffer!.mapAsync(
                GPUMapMode.READ,
                0, // Offset
                this.numBlocks * 500 * 8 // Length
            );
            const copyArrayBuffer =
                this.contourSegmentsStagingBuffer!.getMappedRange(0, this.numBlocks * 500 * 8);
            const data = copyArrayBuffer.slice();
            this.contourSegmentsStagingBuffer!.unmap();
            console.log(new Float32Array(data));

            await this.contourMetaStagingBuffer!.mapAsync(
                GPUMapMode.READ,
                0, // Offset
                this.numBlocks * 50 * 4 // Length
            );
            const copyArrayBuffer2 =
                this.contourMetaStagingBuffer!.getMappedRange(0, this.numBlocks * 50 * 4);
            const data2 = copyArrayBuffer2.slice();
            this.contourMetaStagingBuffer!.unmap();
            console.log(new Uint32Array(data2));

            await this.blockIndexStagingBuffer!.mapAsync(
                GPUMapMode.READ,
                0, // Offset
                this.numBlocks * 4 // Length
            );
            const copyArrayBuffer3 =
                this.blockIndexStagingBuffer!.getMappedRange(0, this.numBlocks * 4);
            const data3 = copyArrayBuffer3.slice();
            this.blockIndexStagingBuffer!.unmap();
            console.log(new Uint32Array(data3));

            await this.workgroupDimensionsStagingBuffer!.mapAsync(
                GPUMapMode.READ,
                0, // Offset
                12 // Length
            );
            const copyArrayBuffer4 =
                this.workgroupDimensionsStagingBuffer!.getMappedRange(0, 12);
            const data4 = copyArrayBuffer4.slice();
            this.workgroupDimensionsStagingBuffer!.unmap();
            console.log(new Uint32Array(data4));
        }
        if (e.key === 'v') {
            this.showContour = !this.showContour
            this.map.triggerRepaint()
        }
    }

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

    async onAdd(map: mapboxgl.Map, _: WebGL2RenderingContext) {
        this.map = map
        this.ready = true

        const mapContainer = map.getContainer();
        const overlay = document.createElement("canvas");
        overlay.style.position = "absolute";
        overlay.style.top = "0";
        overlay.style.left = "0";
        overlay.style.pointerEvents = "none"; // 不挡住地图交互
        overlay.id = 'gpuCanvas'
        mapContainer.appendChild(overlay);
        this.gpuOverlay = overlay
        this.resizeCanvas()

        const device = ezstore.get('gpuDevice') as GPUDevice
        this.timingHelper = new TimingHelper(device)
        this.noTimingHelper = new NoTimingHelper()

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

        this.MSPipeline = await device.createRenderPipelineAsync({
            label: 'marching squares pipeline',
            layout: 'auto',
            vertex: {
                module: device.createShaderModule({
                    code: MSShader
                }),
                entryPoint: 'vsMain'
            },
            fragment: {
                module: device.createShaderModule({
                    code: MSShader
                }),
                entryPoint: 'fsMain',
                targets: [{ format: 'rgba16uint' }]
            },
            primitive: {
                topology: 'triangle-strip',
            }
        })

        this.CTPipeline = await device.createComputePipelineAsync({
            label: 'contour tracing pipeline',
            layout: 'auto',
            compute: {
                module: device.createShaderModule({
                    code: CTComputeShader,
                }),
                entryPoint: "main"
            }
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

        this.testMSPipeline = await device.createRenderPipelineAsync({
            label: 'test MS render pipeline',
            layout: 'auto',
            vertex: {
                module: device.createShaderModule({
                    code: testMSRenderShader
                }),
                entryPoint: 'vsMain'
            },
            fragment: {
                module: device.createShaderModule({
                    code: testMSRenderShader
                }),
                entryPoint: 'fsMain',
                targets: [{ format: format }]
            },
            primitive: {
                topology: 'triangle-list',
            }
        })

        this.testBlockPipeline = await device.createRenderPipelineAsync({
            label: 'test block render pipeline',
            layout: 'auto',
            vertex: {
                module: device.createShaderModule({
                    code: testBlockRenderShader
                }),
                entryPoint: 'vsMain'
            },
            fragment: {
                module: device.createShaderModule({
                    code: testBlockRenderShader
                }),
                entryPoint: 'fsMain',
                targets: [{
                    format: format,
                    // 启用 alpha 混合以使透明度生效，不覆盖底图
                    blend: {
                        color: {
                            srcFactor: 'src-alpha',
                            dstFactor: 'one-minus-src-alpha',
                            operation: 'add'
                        },
                        alpha: {
                            srcFactor: 'one',
                            dstFactor: 'one-minus-src-alpha',
                            operation: 'add'
                        }
                    }
                }]
            },
            primitive: {
                topology: 'triangle-list',
            }
        })

        /////////////
        // Set buffer
        /////////////
        const { positions, indices } = plane(Math.log2(this.sectorSize))
        const positionArray = new Float32Array(positions)
        const indexArray = new Uint16Array(indices)
        const elevationRangeArray = new Float32Array(this.elevationRange)
        const tileSizeArray = new Uint32Array([this.tileSource.tileSize])
        const sectorSizeArray = new Uint32Array([this.sectorSize])
        const blockSizeArray = new Uint32Array([this.blockSize])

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

        const sectorSizeBuffer = device.createBuffer({
            label: 'sector size buffer',
            size: sectorSizeArray.byteLength,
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

        this.blockParamsBuffer = device.createBuffer({
            label: 'block params buffer',
            size: blockSizeArray.byteLength,
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
        })

        // Dynamic tile render buffer
        const maxTileCount = 128
        this.mvpBuffer = device.createBuffer({
            label: 'mvp buffer',
            size: maxTileCount * 16 * 4,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
        });
        this.topLeftBuffer = device.createBuffer({
            label: 'top left buffer',
            size: maxTileCount * 2 * 4,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
        });
        this.scaleBuffer = device.createBuffer({
            label: 'scale buffer',
            size: maxTileCount * 1 * 4,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
        });
        this.textureIndexBuffer = device.createBuffer({
            label: 'texture index buffer',
            size: maxTileCount * 1 * 4,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
        });
        this.neighborDataBuffer = device.createBuffer({
            label: 'neighbor data buffer',
            size: maxTileCount * 32 * 4,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
        });

        // Marching squares buffer
        this.blockNumPerRow = Math.ceil(this.gpuOverlay.width / this.blockSize)
        this.blockNumPerCol = Math.ceil(this.gpuOverlay.height / this.blockSize)
        this.numBlocks = this.blockNumPerRow * this.blockNumPerCol;

        const isoParamsBuffer = device.createBuffer({
            label: 'marching squares iso params buffer',
            size: 4, // isoLevel
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
        })

        const blockInfoBuffer = device.createBuffer({
            label: 'marching squares block info buffer',
            size: 8, // blockSize(u32) + blocksPerRow(u32)
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
        })

        // Contour tracing buffer
        // TODO: filter the empty blocks?

        const contourSegmentsBufferSize = this.numBlocks * 500 * 8;

        this.contourSegmentsBuffer = device.createBuffer({
            label: 'contour segments vertices buffer',
            size: contourSegmentsBufferSize,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST
        });

        this.contourMetaBuffer = device.createBuffer({
            label: 'contour meta buffer',
            size: this.numBlocks * 50 * 4,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST
        });

        this.visitedBuffer = device.createBuffer({
            label: 'visited buffer',
            size: this.numBlocks * this.blockSize * this.blockSize * 4,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
        });

        this.blockIndexBuffer = device.createBuffer({
            label: 'block index buffer',
            size: this.numBlocks * 4,  // 输出有效 block 索引
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
        });

        this.validBlockIndexBuffer = device.createBuffer({
            label: 'valid block index buffer',
            size: this.numBlocks * 4,  // 标记每个 block 是否非空
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
        });

        this.blockIndexStagingBuffer = device.createBuffer({
            label: 'block index staging buffer',
            size: this.numBlocks * 4,  // 最多 numBlocks 个 block 索引
            usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
        });

        this.blockCountBuffer = device.createBuffer({
            label: 'block count buffer',
            size: 4,  // 单个 u32 原子计数器
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
        });

        this.blockCountStagingBuffer = device.createBuffer({
            label: 'block count staging buffer',
            size: 4,
            usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
        });

        this.contourSegmentsStagingBuffer = device.createBuffer({
            size: contourSegmentsBufferSize,
            usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
        });

        this.contourMetaStagingBuffer = device.createBuffer({
            size: this.numBlocks * 50 * 4,
            usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
        });

        device.queue.writeBuffer(uvBuffer, 0, positionArray)
        device.queue.writeBuffer(tileSizeBuffer, 0, tileSizeArray)
        device.queue.writeBuffer(sectorSizeBuffer, 0, sectorSizeArray)
        device.queue.writeBuffer(this.blockParamsBuffer, 0, blockSizeArray)
        device.queue.writeBuffer(this.indexBuffer, 0, indexArray)
        device.queue.writeBuffer(this.lineIndexBuffer, 0, lineIndexArray)
        device.queue.writeBuffer(this.elevationRangeBuffer, 0, elevationRangeArray)
        device.queue.writeBuffer(isoParamsBuffer, 0, new Float32Array([this.isoValue]))
        device.queue.writeBuffer(blockInfoBuffer, 0, new Uint32Array([this.blockSize, this.blockNumPerRow]))

        // Prepare other render resources
        this.terrainTexture = device.createTexture({
            size: [this.gpuOverlay.width, this.gpuOverlay.height],
            format: "rgba16float",
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC,
        })

        this.depthTexture = device.createTexture({
            size: [this.gpuOverlay.width, this.gpuOverlay.height],
            format: "depth24plus",
            usage: GPUTextureUsage.RENDER_ATTACHMENT,
        });

        this.MSResultTexture = device.createTexture({
            label: 'marching squares result texture',
            size: [this.gpuOverlay.width, this.gpuOverlay.height],
            format: "rgba16uint",
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC,
        })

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
                { binding: 2, resource: { buffer: sectorSizeBuffer } },
                { binding: 3, resource: this.tileSource.textureAtlas.createView() },
                { binding: 4, resource: this.tileSource.textureAtlas2.createView() }
            ]
        })

        this.terrainLineRenderGroup = device.createBindGroup({
            layout: this.terrainLinePipeline.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: { buffer: uvBuffer } },
                { binding: 1, resource: { buffer: tileSizeBuffer } },
                { binding: 2, resource: { buffer: sectorSizeBuffer } },
                { binding: 3, resource: this.tileSource.textureAtlas.createView() },
                { binding: 4, resource: this.tileSource.textureAtlas2.createView() }
            ]
        })

        this.MSRenderGroup = device.createBindGroup({
            layout: this.MSPipeline.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: this.terrainTexture.createView() },
                { binding: 1, resource: { buffer: isoParamsBuffer } },
                { binding: 2, resource: { buffer: this.validBlockIndexBuffer } },
                { binding: 3, resource: { buffer: blockInfoBuffer } },
            ]
        })

        this.CTComputeGroup = device.createBindGroup({
            layout: this.CTPipeline.getBindGroupLayout(0),
            entries: [
                {
                    binding: 0,
                    resource: this.MSResultTexture.createView(),
                },
                {
                    binding: 1,
                    resource: {
                        buffer: this.contourSegmentsBuffer,
                    }
                },
                {
                    binding: 2,
                    resource: {
                        buffer: this.contourMetaBuffer,
                    }
                },
                {
                    binding: 3,
                    resource: {
                        buffer: this.visitedBuffer,
                    }
                },
                {
                    binding: 4,
                    resource: {
                        buffer: this.blockIndexBuffer,
                    }
                }
            ]
        })

        this.showRenderGroup = device.createBindGroup({
            layout: this.showPipeline.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: device.createSampler({ minFilter: 'linear', magFilter: 'linear' }) },
                { binding: 1, resource: this.terrainTexture.createView() },
                { binding: 2, resource: this.paletteTexture.createView() },
                { binding: 3, resource: { buffer: this.elevationRangeBuffer } }
            ]
        })

        this.testMSRenderGroup = device.createBindGroup({
            layout: this.testMSPipeline.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: this.MSResultTexture.createView() },
            ]
        })

        this.testBlockRenderGroup = device.createBindGroup({
            layout: this.testBlockPipeline.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: this.MSResultTexture.createView() },
                { binding: 1, resource: { buffer: this.blockParamsBuffer } },
            ]
        })


        //////////// Test GPGPU ////////////
        this.testBGLayout = device.createBindGroupLayout({
            entries: [
                {
                    binding: 0,
                    visibility: GPUShaderStage.COMPUTE,
                    texture: {
                        sampleType: "float",
                    }
                },
                {
                    binding: 1,
                    visibility: GPUShaderStage.COMPUTE,
                    buffer: {
                        type: "storage"
                    }
                },
                {
                    binding: 2,
                    visibility: GPUShaderStage.COMPUTE,
                    buffer: {
                        type: "storage"
                    }
                }
            ]
        });

        this.testPipeline = device.createComputePipeline({
            layout: device.createPipelineLayout({
                bindGroupLayouts: [
                    this.testBGLayout
                ]
            }),
            compute: {
                module: device.createShaderModule({
                    code: testComputeShader,
                }),
                constants: { "0": this.blockSize },
                entryPoint: "main"
            }
        });

        // Block filter pipeline - 从 block mask 读取，无需循环
        this.blockFilterPipeline = await device.createComputePipelineAsync({
            label: 'block filter pipeline',
            layout: 'auto',
            compute: {
                module: device.createShaderModule({
                    code: blockFilterShader,
                }),
                entryPoint: "main"
            }
        });

        this.blockFilterComputeGroup = device.createBindGroup({
            layout: this.blockFilterPipeline.getBindGroupLayout(0),
            entries: [
                {
                    binding: 0,
                    resource: {
                        buffer: this.validBlockIndexBuffer!, // flags 输入
                    }
                },
                {
                    binding: 1,
                    resource: {
                        buffer: this.blockIndexBuffer!, // 输出有效 block 索引
                    }
                },
                {
                    binding: 2,
                    resource: {
                        buffer: this.blockCountBuffer,
                    }
                },
                {
                    binding: 3,
                    resource: {
                        buffer: blockInfoBuffer,
                    }
                }
            ]
        });

        // Prepare indirect pipeline - 将 blockCount 复制到 workgroupDimensions
        this.prepareIndirectPipeline = await device.createComputePipelineAsync({
            label: 'prepare indirect pipeline',
            layout: 'auto',
            compute: {
                module: device.createShaderModule({
                    code: prepareIndirectShader,
                }),
                entryPoint: "main"
            }
        });

        // 创建 workgroupDimensions buffer（用于间接 dispatch）
        this.workgroupDimensionsBuffer = device.createBuffer({
            label: 'workgroup dimensions buffer',
            size: 12,  // 3 * u32 = [x, y, z]
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.INDIRECT | GPUBufferUsage.COPY_SRC,
        });

        this.workgroupDimensionsStagingBuffer = device.createBuffer({
            label: 'workgroup dimensions staging buffer',
            size: 12,  // 3 * u32 = [x, y, z]
            usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
        });

        this.prepareIndirectComputeGroup = device.createBindGroup({
            layout: this.prepareIndirectPipeline.getBindGroupLayout(0),
            entries: [
                {
                    binding: 0,
                    resource: {
                        buffer: this.blockCountBuffer,
                    }
                },
                {
                    binding: 1,
                    resource: {
                        buffer: this.workgroupDimensionsBuffer,
                    }
                }
            ]
        });




        this.gpuContext = context
        this.gpuDevice = device
        this.indexCount = indices.length

        // Keyboard export binding
        window.addEventListener('keydown', this.onKeyDown)
    }

    async render(_: WebGL2RenderingContext, _matrix: number[]) {

        // if (!this.program || !this.vertexBuffer || !this.indexBuffer) return
        if (!this.ready) {
            this.map.triggerRepaint()
            return
        }

        if (!this.gpuOverlay || !this.gpuDevice || !this.gpuContext
            || !this.terrainPipeline || !this.terrainLinePipeline || !this.showPipeline
            || !this.indexBuffer || !this.lineIndexBuffer
            || !this.terrainTexture || !this.depthTexture
            || !this.MSPipeline || !this.MSResultTexture
            || !this.CTPipeline || !this.CTComputeGroup
            || !this.mvpBuffer || !this.topLeftBuffer || !this.scaleBuffer || !this.textureIndexBuffer || !this.neighborDataBuffer
            || !this.contourSegmentsBuffer || !this.contourMetaBuffer
            || !this.timingHelper || !this.noTimingHelper
            || !this.testMSPipeline || !this.testMSRenderGroup
            || !this.testBlockPipeline || !this.testBlockRenderGroup || !this.blockParamsBuffer
            || !this.blockFilterPipeline || !this.blockFilterComputeGroup
            || !this.prepareIndirectPipeline || !this.prepareIndirectComputeGroup
            || !this.blockIndexBuffer || !this.validBlockIndexBuffer
            || !this.blockCountBuffer || !this.workgroupDimensionsBuffer) {
            return
        }

        const tiles = this.tileSource.coveringTiles()
        const validTiles = tiles.filter(tile => (tile.currentTextureIndex !== -1))
        // console.log(validTiles.map(tile => { return { index: tile.currentTextureIndex, id: tile.overscaledTileID } }))
        const tileCount = validTiles.length;
        if (tileCount === 0) {
            // Clear the canvas (IMPORTANT!!)
            const encoder = this.gpuDevice.createCommandEncoder();
            const pass = encoder.beginRenderPass({
                colorAttachments: [
                    {
                        view: this.gpuContext.getCurrentTexture().createView(),
                        loadOp: 'clear',
                        clearValue: { r: 0.0, g: 0.0, b: 0.0, a: 0.0 },
                        storeOp: 'store',
                    },
                ],
            });

            pass.end();

            this.gpuDevice.queue.submit([encoder.finish()]);
            return
        }

        const commandEncoder = this.gpuDevice.createCommandEncoder()

        ////
        // Prepare dynamic bind group resource
        ////

        const mvpArray = new Float32Array(tileCount * 16);
        const topLeftArray = new Float32Array(tileCount * 2);
        const scaleArray = new Float32Array(tileCount);
        const textureIndexArray = new Uint32Array(tileCount);

        // Prepare neighbor data
        const tileInfo = validTiles.map(tile => {
            let { x, y, z } = tile.overscaledTileID.canonical
            return { key: tile.overscaledTileID.canonical.key, x, y, z }
        })
        const neighborData = computeTileNeighbors(tileInfo)

        // [neighborIndex, levelDiff, edgeIndex, samplingDirIdx] arranged alternately in the sequence N, S, W, E, NW, NE, SW, SE
        // valuesPerTile(32) = neighborCount(8) * valuesPerNeighbor(4)
        const neighborDataArray = new Int32Array(tileCount * 32);


        validTiles.forEach((rasterTile, i) => {
            const posMatrix = rasterTile.tilePosMatrix();
            const tMVP = mat4.create();
            mat4.multiply(tMVP, this.tileManager.sharingVPMatrix, posMatrix);

            mvpArray.set(tMVP, i * 16);
            topLeftArray.set(rasterTile.u_topLeft, i * 2);
            scaleArray.set([rasterTile.u_scale], i);
            textureIndexArray.set([rasterTile.currentTextureIndex], i);

            // Fill neighbor data array
            const baseIndex = i * 32;
            const tileNeighborData = neighborData.get(i)!
            const samplingIndices = computeSamplingIndices(tileNeighborData)    // determine which directional texture to sample
            tileNeighborData.forEach((n, ni) => {
                const offset = baseIndex + ni * 4;
                neighborDataArray[offset] = n.neighborIndex;
                neighborDataArray[offset + 1] = n.levelDiff;
                neighborDataArray[offset + 2] = n.edgeIndex;
                neighborDataArray[offset + 3] = samplingIndices[ni];
            });
        });

        this.gpuDevice.queue.writeBuffer(this.mvpBuffer, 0, mvpArray)
        this.gpuDevice.queue.writeBuffer(this.topLeftBuffer, 0, topLeftArray)
        this.gpuDevice.queue.writeBuffer(this.scaleBuffer, 0, scaleArray)
        this.gpuDevice.queue.writeBuffer(this.textureIndexBuffer, 0, textureIndexArray)
        this.gpuDevice.queue.writeBuffer(this.neighborDataBuffer, 0, neighborDataArray)

        // 清空 block 索引标记缓冲，供 marching squares 标记有效 block
        commandEncoder.clearBuffer(this.blockIndexBuffer)
        commandEncoder.clearBuffer(this.validBlockIndexBuffer!)

        // Bind tile render group
        const tileRenderGroup = this.gpuDevice.createBindGroup({
            layout: this.terrainPipeline.getBindGroupLayout(1),
            entries: [
                { binding: 0, resource: { buffer: this.mvpBuffer } },
                { binding: 1, resource: { buffer: this.topLeftBuffer } },
                { binding: 2, resource: { buffer: this.scaleBuffer } },
                { binding: 3, resource: { buffer: this.textureIndexBuffer } },
                { binding: 4, resource: { buffer: this.neighborDataBuffer } },
            ],
        });


        const tileLineRenderGroup = this.gpuDevice.createBindGroup({
            layout: this.terrainLinePipeline.getBindGroupLayout(1),
            entries: [
                { binding: 0, resource: { buffer: this.mvpBuffer } },
                { binding: 1, resource: { buffer: this.topLeftBuffer } },
                { binding: 2, resource: { buffer: this.scaleBuffer } },
                { binding: 3, resource: { buffer: this.textureIndexBuffer } },
                { binding: 4, resource: { buffer: this.neighborDataBuffer } },
            ],
        });

        ////
        // Render pass 1 —— Terrain pass(2000us)
        ////

        // Draw triangle mesh
        const terrainRenderPass = this.noTimingHelper.beginRenderPass(commandEncoder, {
            colorAttachments: [
                {
                    view: this.terrainTexture.createView(),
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
        terrainRenderPass.setBindGroup(1, tileRenderGroup)
        terrainRenderPass.setIndexBuffer(this.indexBuffer, "uint16");
        terrainRenderPass.drawIndexed(this.indexCount, tileCount)

        // Draw line
        // terrainRenderPass.setPipeline(this.terrainLinePipeline)
        // terrainRenderPass.setBindGroup(0, this.terrainLineRenderGroup)
        // terrainRenderPass.setBindGroup(1, tileLineRenderGroup)
        // terrainRenderPass.setIndexBuffer(this.lineIndexBuffer, "uint16");
        // terrainRenderPass.drawIndexed(this.indexCount / 3 * 6, tileCount)

        terrainRenderPass.end()


        ////
        // Render pass 2 —— Marching sqaures pass(1500us)
        ////
        // const MSRenderPass = this.noTimingHelper.beginRenderPass(commandEncoder, {
        //     colorAttachments: [
        //         {
        //             view: this.MSResultTexture.createView(),
        //             clearValue: { r: 0, g: 0, b: 0, a: 0.0 },
        //             loadOp: 'clear',
        //             storeOp: 'store'
        //         }
        //     ]
        // })

        // MSRenderPass.setPipeline(this.MSPipeline)
        // MSRenderPass.setBindGroup(0, this.MSRenderGroup)
        // MSRenderPass.draw(4)
        // MSRenderPass.end()

        ////
        // Compute pass 1 —— Block filter: 提取包含等高线的 block(70us)
        ////
        // 初始化计数器为 0，清空索引 buffer
        // this.gpuDevice.queue.writeBuffer(this.blockCountBuffer, 0, new Uint32Array([0]))
        // commandEncoder.clearBuffer(this.blockIndexBuffer)

        // const blockFilterPass = this.noTimingHelper.beginComputePass(commandEncoder)
        // blockFilterPass.setPipeline(this.blockFilterPipeline)
        // blockFilterPass.setBindGroup(0, this.blockFilterComputeGroup)
        // blockFilterPass.dispatchWorkgroups(this.blockNumPerRow, this.blockNumPerCol, 1)
        // blockFilterPass.end()

        // commandEncoder.copyBufferToBuffer(
        //     this.blockIndexBuffer,
        //     0,
        //     this.blockIndexStagingBuffer!,
        //     0,
        //     this.numBlocks * 4
        // )

        ////
        // Compute pass 2 —— Prepare indirect: 将 blockCount 复制到 workgroupDimensions(8us)
        ////
        // const prepareIndirectPass = this.noTimingHelper.beginComputePass(commandEncoder)
        // prepareIndirectPass.setPipeline(this.prepareIndirectPipeline)
        // prepareIndirectPass.setBindGroup(0, this.prepareIndirectComputeGroup)
        // prepareIndirectPass.dispatchWorkgroups(1, 1, 1)
        // prepareIndirectPass.end()

        // commandEncoder.copyBufferToBuffer(
        //     this.workgroupDimensionsBuffer,
        //     0,
        //     this.workgroupDimensionsStagingBuffer!,
        //     0,
        //     12
        // )

        ////
        // Compute pass 3 —— Block-wise contour tracing pass(7000us 压缩到 1200us)
        ////
        // const CTComputePass = this.timingHelper.beginComputePass(commandEncoder)
        // CTComputePass.setPipeline(this.CTPipeline)
        // CTComputePass.setBindGroup(0, this.CTComputeGroup)
        // CTComputePass.dispatchWorkgroupsIndirect(this.workgroupDimensionsBuffer, 0)
        // CTComputePass.end()

        // // 复制结果到 staging buffers
        // commandEncoder.copyBufferToBuffer(
        //     this.contourSegmentsBuffer,
        //     0,
        //     this.contourSegmentsStagingBuffer!,
        //     0,
        //     this.numBlocks * 500 * 8
        // )

        // commandEncoder.copyBufferToBuffer(
        //     this.contourMetaBuffer,
        //     0,
        //     this.contourMetaStagingBuffer!,
        //     0,
        //     this.numBlocks * 50 * 4
        // )

        ////// Show Pass /////(1800us)
        const showRenderPass = this.noTimingHelper.beginRenderPass(commandEncoder, {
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

        ////// Block Debug Pass —— 分块可视化 ///// 
        // const blockRenderPass = this.noTimingHelper.beginRenderPass(commandEncoder, {
        //     colorAttachments: [
        //         {
        //             view: this.gpuContext.getCurrentTexture().createView(),
        //             loadOp: 'load',   // 叠加显示
        //             storeOp: 'store'
        //         }
        //     ]
        // })

        // blockRenderPass.setPipeline(this.testBlockPipeline)
        // blockRenderPass.setBindGroup(0, this.testBlockRenderGroup)
        // blockRenderPass.draw(3) // 全屏三角形
        // blockRenderPass.end()

        ////// Test MS Render Pass —— 显示 marching squares 结果纹理 /////
        // const testMSRenderPass = this.noTimingHelper.beginRenderPass(commandEncoder, {
        //     colorAttachments: [
        //         {
        //             view: this.gpuContext.getCurrentTexture().createView(),
        //             clearValue: { r: 0.0, g: 0.0, b: 0.0, a: 0.0 },
        //             loadOp: 'clear',  // 直接覆盖屏幕
        //             storeOp: 'store'
        //         }
        //     ]
        // })

        // testMSRenderPass.setPipeline(this.testMSPipeline)
        // testMSRenderPass.setBindGroup(0, this.testMSRenderGroup)
        // testMSRenderPass.draw(3)  // 全屏三角形需要 3 个顶点
        // testMSRenderPass.end()

        // if (this.showContour) {

        //     ////// Test Render //////
        //     const testRenderPipeline = this.gpuDevice.createRenderPipeline({
        //         label: 'test render pipeline',
        //         layout: 'auto',
        //         vertex: {
        //             module: this.gpuDevice.createShaderModule({
        //                 code: testRenderShader
        //             }),
        //             entryPoint: 'vsMain'
        //         },
        //         fragment: {
        //             module: this.gpuDevice.createShaderModule({
        //                 code: testRenderShader
        //             }),
        //             entryPoint: 'fsMain',
        //             targets: [{ format: navigator.gpu.getPreferredCanvasFormat() }]
        //         },
        //         primitive: {
        //             topology: 'line-strip',
        //         },
        //     })

        //     const testRenderBindGroup = this.gpuDevice.createBindGroup({
        //         layout: testRenderPipeline.getBindGroupLayout(0),
        //         entries: [
        //             { binding: 0, resource: { buffer: this.contourSegmentsBuffer } },
        //             { binding: 1, resource: { buffer: this.contourMetaBuffer } },
        //         ]
        //     })

        //     const testRenderPass = commandEncoder.beginRenderPass({
        //         colorAttachments: [
        //             {
        //                 view: this.gpuContext.getCurrentTexture().createView(),
        //                 loadOp: 'load',
        //                 storeOp: 'store'
        //             }
        //         ]
        //     })
        //     testRenderPass.setPipeline(testRenderPipeline!)
        //     testRenderPass.setBindGroup(0, testRenderBindGroup)
        //     for (let i = 0; i < this.numBlocks; i++) {
        //         testRenderPass.draw(500, 1, 0, i)
        //     }
        //     testRenderPass.end()
        // }

        // 清理 buffers
        commandEncoder.clearBuffer(this.mvpBuffer)
        commandEncoder.clearBuffer(this.topLeftBuffer)
        commandEncoder.clearBuffer(this.scaleBuffer)
        commandEncoder.clearBuffer(this.textureIndexBuffer)
        commandEncoder.clearBuffer(this.neighborDataBuffer)
        commandEncoder.clearBuffer(this.contourSegmentsBuffer)
        commandEncoder.clearBuffer(this.contourSegmentsStagingBuffer!)

        // 提交所有命令
        this.gpuDevice.queue.submit([commandEncoder.finish()])

        // this.timingHelper.getResult().then(gpuTime => {
        //     console.log(`GPU time: ${gpuTime / 1000}us`)
        // })
    }

    onRemove() {
        window.removeEventListener('keydown', this.onKeyDown)
    }

    private async exportTerrainTexture() {
        try {
            if (!this.gpuDevice || !this.terrainTexture || !this.gpuOverlay) return

            const device = this.gpuDevice
            const width = this.gpuOverlay.width
            const height = this.gpuOverlay.height

            const bytesPerPixel = 8 // RGBA16F => 4 channels * 2 bytes
            const unpaddedBytesPerRow = width * bytesPerPixel
            const paddedBytesPerRow = Math.ceil(unpaddedBytesPerRow / 256) * 256
            const bufferSize = paddedBytesPerRow * height

            const readBuffer = device.createBuffer({
                label: 'terrain readback buffer',
                size: bufferSize,
                usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
            })

            const encoder = device.createCommandEncoder()
            encoder.copyTextureToBuffer(
                { texture: this.terrainTexture },
                { buffer: readBuffer, bytesPerRow: paddedBytesPerRow, rowsPerImage: height },
                { width, height, depthOrArrayLayers: 1 },
            )
            device.queue.submit([encoder.finish()])

            await readBuffer.mapAsync(GPUMapMode.READ)
            const mapped = readBuffer.getMappedRange()

            // 去除每行 256 字节对齐填充，并仅导出 R 通道（单通道 16F）
            // 源纹理为 RGBA16F：每像素 8 字节（R:2, G:2, B:2, A:2），R 通道在每像素偏移 0..1
            const src = new Uint8Array(mapped)
            const outRowBytes = width * 2 // 单通道 half-float
            const out = new Uint8Array(outRowBytes * height)
            for (let y = 0; y < height; y++) {
                const rowSrcBase = y * paddedBytesPerRow
                const rowDstBase = y * outRowBytes
                for (let x = 0; x < width; x++) {
                    const srcPixelBase = rowSrcBase + x * bytesPerPixel
                    const dstPixelBase = rowDstBase + x * 2
                    // 拷贝 R 通道的两个字节（half-float，小端）
                    out[dstPixelBase] = src[srcPixelBase]
                    out[dstPixelBase + 1] = src[srcPixelBase + 1]
                }
            }
            console.log(out)
            readBuffer.unmap()

            const blob = new Blob([out.buffer], { type: 'application/octet-stream' })
            const url = URL.createObjectURL(blob)
            const a = document.createElement('a')
            a.href = url
            a.download = `terrain_r16f_${width}x${height}.raw`
            document.body.appendChild(a)
            a.click()
            a.remove()
            setTimeout(() => URL.revokeObjectURL(url), 1000)
        } catch (err) {
            console.error('Export terrainTexture failed:', err)
        }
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

function test() {
    const sample = testData.map(tile => {
        return {
            key: tile.index,
            z: tile.id.canonical.z,
            x: tile.id.canonical.x,
            y: tile.id.canonical.y
        }
    })
    const out = computeTileNeighbors(sample);
    let count = 0;
    for (const t of sample) {
        const list = out.get(t.key)!;
        console.log(count++, t.key, list)
    }
}