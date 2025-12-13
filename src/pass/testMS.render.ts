import testMSRenderShader from '../shaders/testMS.render.wgsl?raw'

type TestMSInput = {
    MSResultTexture: GPUTexture
    context: GPUCanvasContext
}

export default class TestMSRenderer {

    private device: GPUDevice
    private context!: GPUCanvasContext

    private testMSPipeline!: GPURenderPipeline

    private testMSRenderGroup!: GPUBindGroup

    private constructor(device: GPUDevice) {
        this.device = device
    }

    static create(device: GPUDevice, input: TestMSInput) {

        const t = new TestMSRenderer(device)

        t.context = input.context

        t.testMSPipeline = device.createRenderPipeline({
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
                targets: [{ format: input.context.getConfiguration()!.format }]
            },
            primitive: {
                topology: 'triangle-list',
            }
        })

        t.testMSRenderGroup = device.createBindGroup({
            layout: t.testMSPipeline.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: input.MSResultTexture.createView() },
            ]
        })

        return t
    }

    render() {
        const commandEncoder = this.device.createCommandEncoder()

        const testMSRenderPass = commandEncoder.beginRenderPass({
            colorAttachments: [
                {
                    view: this.context.getCurrentTexture().createView(),
                    clearValue: { r: 0.0, g: 0.0, b: 0.0, a: 0.0 },
                    loadOp: 'clear',  // 直接覆盖屏幕
                    storeOp: 'store'
                }
            ]
        })

        testMSRenderPass.setPipeline(this.testMSPipeline)
        testMSRenderPass.setBindGroup(0, this.testMSRenderGroup)
        testMSRenderPass.draw(3)  // 全屏三角形需要 3 个顶点
        testMSRenderPass.end()

        this.device.queue.submit([commandEncoder.finish()])
    }
}