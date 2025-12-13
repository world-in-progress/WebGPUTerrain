import TileManager from '../core/tile_manager'
import TileSource from '../core/tile_source'
import ezstore from '../core/store'
import testData from './testData'

import TerrainRenderer from '../pass/terrain.render'
import ContourComputer from '../pass/contour.compute'
import ShowRenderer from '../pass/show.render'
import TestMSRenderer from '../pass/testMS.render'
import TestBlockRenderer from '../pass/testBlock.render'
import TestContourRenderer from '../pass/testContour.render'

export class TileDrivenLayer implements mapboxgl.CustomLayerInterface {
    id: string
    type: 'custom' = 'custom'
    renderingMode: '3d' = '3d'
    map!: mapboxgl.Map
    ready: boolean = false

    // Tile resources
    tileManager: TileManager
    tileSource: TileSource

    private terrainRenderer!: TerrainRenderer
    private contourComputer!: ContourComputer
    private showRenderer!: ShowRenderer
    private testMSRenderer!: TestMSRenderer
    private testBlockRenderer!: TestBlockRenderer
    private testContourRenderer!: TestContourRenderer

    // GPU config
    private gpuOverlay: HTMLCanvasElement | null = null
    private gpuContext: GPUCanvasContext | null = null
    private gpuDevice: GPUDevice | null = null

    /////// TEST GPGPU ///////
    private showContour: boolean = false

    // Key handler
    private onKeyDown = async (e: KeyboardEvent) => {
        // if (e.key === 's') {
        //     // this.exportTerrainTexture().catch(console.error)
        // }
        if (e.key === 'c') {
            const data = await this.contourComputer.getContourData()
            console.log(new Float32Array(data.contourSegments), new Uint32Array(data.contourMeta));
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

        const terrainTexture = device.createTexture({
            size: [this.gpuOverlay.width, this.gpuOverlay.height],
            format: "rgba16float",
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC,
        })

        const depthTexture = device.createTexture({
            size: [this.gpuOverlay.width, this.gpuOverlay.height],
            format: "depth24plus",
            usage: GPUTextureUsage.RENDER_ATTACHMENT,
        });

        this.terrainRenderer = TerrainRenderer.create(device, terrainTexture, depthTexture, { tileSource: this.tileSource, tileManager: this.tileManager })
        this.contourComputer = ContourComputer.create(device, { terrainTexture })
        this.showRenderer = await ShowRenderer.create(device, { terrainTexture, context })
        this.testMSRenderer = TestMSRenderer.create(device, { MSResultTexture: this.contourComputer.getMSResultTexture(), context })
        this.testBlockRenderer = TestBlockRenderer.create(
            device,
            {
                texture: this.contourComputer.getMSResultTexture(),
                blockSize: this.contourComputer.getBlockInfo().blockSize,
                context
            }
        )
        this.testContourRenderer = TestContourRenderer.create(
            device,
            {
                blockNum: this.contourComputer.getBlockInfo().blockNum,
                contourSegmentsBuffer: this.contourComputer.getContourBuffer().contourSegmentsBuffer,
                contourMetaBuffer: this.contourComputer.getContourBuffer().contourMetaBuffer,
                context
            }
        )

        this.gpuContext = context
        this.gpuDevice = device

        // Keyboard export binding
        window.addEventListener('keydown', this.onKeyDown)
    }

    async render(_: WebGL2RenderingContext, _matrix: number[]) {

        // if (!this.program || !this.vertexBuffer || !this.indexBuffer) return
        if (!this.ready) {
            this.map.triggerRepaint()
            return
        }

        if (!this.gpuOverlay || !this.gpuDevice || !this.gpuContext) return

        ////
        // Render pass 1 —— Terrain pass(2000us)
        ////
        const hasTile = this.terrainRenderer.render()

        if (!hasTile) {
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

        const contourResult = this.contourComputer.compute()

        ////// Show Pass /////(1800us)
        this.showRenderer.render()

        ////// Block Debug Pass —— 分块可视化 ///// 
        this.testBlockRenderer.render()

        //// Test MS Render Pass —— 显示 marching squares 结果纹理 /////
        // this.testMSRenderer.render()

        if (this.showContour) {
            this.testContourRenderer.render()
        }
    }

    onRemove() {
        window.removeEventListener('keydown', this.onKeyDown)
    }

    // private async exportTerrainTexture() {
    //     try {
    //         if (!this.gpuDevice || !this.terrainTexture || !this.gpuOverlay) return

    //         const device = this.gpuDevice
    //         const width = this.gpuOverlay.width
    //         const height = this.gpuOverlay.height

    //         const bytesPerPixel = 8 // RGBA16F => 4 channels * 2 bytes
    //         const unpaddedBytesPerRow = width * bytesPerPixel
    //         const paddedBytesPerRow = Math.ceil(unpaddedBytesPerRow / 256) * 256
    //         const bufferSize = paddedBytesPerRow * height

    //         const readBuffer = device.createBuffer({
    //             label: 'terrain readback buffer',
    //             size: bufferSize,
    //             usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    //         })

    //         const encoder = device.createCommandEncoder()
    //         encoder.copyTextureToBuffer(
    //             { texture: this.terrainTexture },
    //             { buffer: readBuffer, bytesPerRow: paddedBytesPerRow, rowsPerImage: height },
    //             { width, height, depthOrArrayLayers: 1 },
    //         )
    //         device.queue.submit([encoder.finish()])

    //         await readBuffer.mapAsync(GPUMapMode.READ)
    //         const mapped = readBuffer.getMappedRange()

    //         // 去除每行 256 字节对齐填充，并仅导出 R 通道（单通道 16F）
    //         // 源纹理为 RGBA16F：每像素 8 字节（R:2, G:2, B:2, A:2），R 通道在每像素偏移 0..1
    //         const src = new Uint8Array(mapped)
    //         const outRowBytes = width * 2 // 单通道 half-float
    //         const out = new Uint8Array(outRowBytes * height)
    //         for (let y = 0; y < height; y++) {
    //             const rowSrcBase = y * paddedBytesPerRow
    //             const rowDstBase = y * outRowBytes
    //             for (let x = 0; x < width; x++) {
    //                 const srcPixelBase = rowSrcBase + x * bytesPerPixel
    //                 const dstPixelBase = rowDstBase + x * 2
    //                 // 拷贝 R 通道的两个字节（half-float，小端）
    //                 out[dstPixelBase] = src[srcPixelBase]
    //                 out[dstPixelBase + 1] = src[srcPixelBase + 1]
    //             }
    //         }
    //         console.log(out)
    //         readBuffer.unmap()

    //         const blob = new Blob([out.buffer], { type: 'application/octet-stream' })
    //         const url = URL.createObjectURL(blob)
    //         const a = document.createElement('a')
    //         a.href = url
    //         a.download = `terrain_r16f_${width}x${height}.raw`
    //         document.body.appendChild(a)
    //         a.click()
    //         a.remove()
    //         setTimeout(() => URL.revokeObjectURL(url), 1000)
    //     } catch (err) {
    //         console.error('Export terrainTexture failed:', err)
    //     }
    // }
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

