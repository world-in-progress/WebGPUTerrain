import testBlockRenderShader from '../shaders/testBlock.render.wgsl?raw'

type TestBlockInput = {
    texture: GPUTexture
    blockSize: number
    context: GPUCanvasContext
}

export default class TestBlockRenderer {

    private device: GPUDevice
    private context!: GPUCanvasContext

    private testBlockPipeline!: GPURenderPipeline

    private testBlockRenderGroup!: GPUBindGroup

    private constructor(device: GPUDevice) {
        this.device = device
    }

    static create(device: GPUDevice, input: TestBlockInput) {

        const t = new TestBlockRenderer(device)

        t.context = input.context

        t.testBlockPipeline = device.createRenderPipeline({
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
                    format: input.context.getConfiguration()!.format,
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

        const blockParamsBuffer = device.createBuffer({
            label: 'block params buffer',
            size: 4,
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
        })

        device.queue.writeBuffer(blockParamsBuffer, 0, new Uint32Array([input.blockSize]))

        t.testBlockRenderGroup = device.createBindGroup({
            layout: t.testBlockPipeline.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: input.texture.createView() },
                { binding: 1, resource: { buffer: blockParamsBuffer } },
            ]
        })

        return t
    }

    render() {
        const commandEncoder = this.device.createCommandEncoder()

        const blockRenderPass = commandEncoder.beginRenderPass({
            colorAttachments: [
                {
                    view: this.context.getCurrentTexture().createView(),
                    loadOp: 'load',
                    storeOp: 'store'
                }
            ]
        })

        blockRenderPass.setPipeline(this.testBlockPipeline)
        blockRenderPass.setBindGroup(0, this.testBlockRenderGroup)
        blockRenderPass.draw(3)
        blockRenderPass.end()

        this.device.queue.submit([commandEncoder.finish()])
    }
}