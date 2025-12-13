import testRenderShader from '../shaders/test.render.wgsl?raw'

type TestContourInput = {
    blockNum: number
    contourSegmentsBuffer: GPUBuffer
    contourMetaBuffer: GPUBuffer
    context: GPUCanvasContext
}

export default class TestContourRenderer {

    private device: GPUDevice
    private context!: GPUCanvasContext
    private blockNum!: number

    private testPipeline!: GPURenderPipeline

    private testRenderGroup!: GPUBindGroup

    private constructor(device: GPUDevice) {
        this.device = device
    }

    static create(device: GPUDevice, input: TestContourInput) {

        const t = new TestContourRenderer(device)

        t.context = input.context
        t.blockNum = input.blockNum

        t.testPipeline = device.createRenderPipeline({
            label: 'test render pipeline',
            layout: 'auto',
            vertex: {
                module: device.createShaderModule({
                    code: testRenderShader
                }),
                entryPoint: 'vsMain'
            },
            fragment: {
                module: device.createShaderModule({
                    code: testRenderShader
                }),
                entryPoint: 'fsMain',
                targets: [{ format: input.context.getConfiguration()!.format }]
            },
            primitive: {
                topology: 'line-strip',
            },
        })

        t.testRenderGroup = device.createBindGroup({
            layout: t.testPipeline.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: { buffer: input.contourSegmentsBuffer } },
                { binding: 1, resource: { buffer: input.contourMetaBuffer } },
            ]
        })

        return t
    }

    render() {
        const commandEncoder = this.device.createCommandEncoder()

        const testRenderPass = commandEncoder.beginRenderPass({
            colorAttachments: [
                {
                    view: this.context.getCurrentTexture().createView(),
                    loadOp: 'load',
                    storeOp: 'store'
                }
            ]
        })
        testRenderPass.setPipeline(this.testPipeline)
        testRenderPass.setBindGroup(0, this.testRenderGroup)
        for (let i = 0; i < this.blockNum; i++) {
            testRenderPass.draw(500, 1, 0, i)
        }
        testRenderPass.end()

        this.device.queue.submit([commandEncoder.finish()])
    }
}