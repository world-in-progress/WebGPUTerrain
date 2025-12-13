import { TimingHelper, NoTimingHelper } from '../util/timingHelper'
import showMeshShader from '../shaders/show.wgsl?raw'

type ShowInput = {
    terrainTexture: GPUTexture
    context: GPUCanvasContext
}

export default class ShowRenderer {

    private device: GPUDevice
    private context!: GPUCanvasContext

    private showPipeline!: GPURenderPipeline

    private showRenderGroup!: GPUBindGroup

    private elevationRange = [-20.5389251709, 17.6541957855]
    private paletteTexture!: GPUTexture

    private timingHelper!: TimingHelper
    private noTimingHelper!: NoTimingHelper

    private constructor(device: GPUDevice) {
        this.device = device
    }

    static async create(device: GPUDevice, input: ShowInput) {

        const s = new ShowRenderer(device)

        s.context = input.context

        s.showPipeline = device.createRenderPipeline({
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
                targets: [{ format: input.context.getConfiguration()!.format }]
            },
            primitive: {
                topology: 'triangle-strip',
            }
        })

        const elevationRangeArray = new Float32Array(s.elevationRange)

        const elevationRangeBuffer = device.createBuffer({
            label: 'elevation range buffer',
            size: elevationRangeArray.byteLength,
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
        })

        device.queue.writeBuffer(elevationRangeBuffer, 0, elevationRangeArray)
        // device.queue.writeBuffer(c.blockParamsBuffer, 0, blockSizeArray)


        // Prepare other render resources

        const paletteBitmap = await loadImage('/images/palette.png')

        s.paletteTexture = device.createTexture({
            label: 'palette texture',
            format: 'rgba8unorm',
            size: [paletteBitmap.width, paletteBitmap.height],
            usage: GPUTextureUsage.TEXTURE_BINDING |
                GPUTextureUsage.COPY_DST |
                GPUTextureUsage.RENDER_ATTACHMENT,
        });

        device.queue.copyExternalImageToTexture(
            { source: paletteBitmap, flipY: false },
            { texture: s.paletteTexture },
            { width: paletteBitmap.width, height: paletteBitmap.height },
        );

        // Set bind groups
        s.showRenderGroup = device.createBindGroup({
            layout: s.showPipeline.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: device.createSampler({ minFilter: 'linear', magFilter: 'linear' }) },
                { binding: 1, resource: input.terrainTexture.createView() },
                { binding: 2, resource: s.paletteTexture.createView() },
                { binding: 3, resource: { buffer: elevationRangeBuffer } }
            ]
        })

        s.timingHelper = new TimingHelper(device)
        s.noTimingHelper = new NoTimingHelper()

        return s
    }

    render() {
        const commandEncoder = this.device.createCommandEncoder()

        const showRenderPass = this.noTimingHelper.beginRenderPass(commandEncoder, {
            colorAttachments: [
                {
                    view: this.context.getCurrentTexture().createView(),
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

        this.device.queue.submit([commandEncoder.finish()])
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