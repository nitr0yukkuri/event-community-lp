use wasm_bindgen::prelude::*;
use web_sys::OffscreenCanvas;
use crate::{dimension,particle_count,workgroups,MAX_PARTICLES};
use wgpu::util::DeviceExt;
use std::sync::{Arc, atomic::{AtomicBool, Ordering}};

#[repr(C)]
#[derive(Clone,Copy,bytemuck::Pod,bytemuck::Zeroable)]
struct Params { time: f32, aspect: f32, count: u32, _pad: u32 }

#[wasm_bindgen]
pub struct Renderer {
    canvas: OffscreenCanvas,
    surface: wgpu::Surface<'static>,
    device: wgpu::Device,
    queue: wgpu::Queue,
    config: wgpu::SurfaceConfiguration,
    uniform: wgpu::Buffer,
    completion: wgpu::Buffer,
    compute_bind: wgpu::BindGroup,
    render_bind: wgpu::BindGroup,
    compute: wgpu::ComputePipeline,
    render: wgpu::RenderPipeline,
    count: u32,
    failed: Arc<AtomicBool>,
    first_complete: Arc<AtomicBool>,
    frame_pending: Arc<AtomicBool>,
}
fn js_err(e: impl std::fmt::Display) -> JsValue { JsValue::from_str(&e.to_string()) }

#[wasm_bindgen]
impl Renderer {
    pub async fn create(canvas: OffscreenCanvas,width:u32,height:u32) -> Result<Renderer,JsValue> {
        let instance=wgpu::Instance::new(&wgpu::InstanceDescriptor { backends:wgpu::Backends::BROWSER_WEBGPU,..Default::default() });
        let surface=instance.create_surface(wgpu::SurfaceTarget::OffscreenCanvas(canvas.clone())).map_err(js_err)?;
        let adapter=instance.request_adapter(&wgpu::RequestAdapterOptions { compatible_surface:Some(&surface),..Default::default() }).await.ok_or_else(|| JsValue::from_str("no WebGPU adapter"))?;
        let (device,queue)=adapter.request_device(&wgpu::DeviceDescriptor { label:Some("community graphics"),required_features:wgpu::Features::empty(),required_limits:wgpu::Limits::default(),memory_hints:wgpu::MemoryHints::default() },None).await.map_err(js_err)?;
        let failed = Arc::new(AtomicBool::new(false));
        let lost = Arc::clone(&failed);
        device.set_device_lost_callback(move |_, _| { lost.store(true, Ordering::SeqCst); });
        let uncaptured = Arc::clone(&failed);
        device.on_uncaptured_error(Box::new(move |_| { uncaptured.store(true, Ordering::SeqCst); }));
        device.push_error_scope(wgpu::ErrorFilter::Validation);
        let (width,height)=(dimension(width),dimension(height));
        canvas.set_width(width);canvas.set_height(height);
        let config=surface.get_default_config(&adapter,width,height).ok_or_else(||JsValue::from_str("no surface configuration"))?;
        surface.configure(&device,&config);
        let shader=device.create_shader_module(wgpu::ShaderModuleDescriptor{label:Some("particle shader"),source:wgpu::ShaderSource::Wgsl(include_str!("particles.wgsl").into())});
        let uniform=device.create_buffer_init(&wgpu::util::BufferInitDescriptor{label:Some("params"),contents:bytemuck::bytes_of(&Params{time:0.,aspect:1.,count:0,_pad:0}),usage:wgpu::BufferUsages::UNIFORM|wgpu::BufferUsages::COPY_DST|wgpu::BufferUsages::COPY_SRC});
        let completion=device.create_buffer(&wgpu::BufferDescriptor{label:Some("first frame completion"),size:4,usage:wgpu::BufferUsages::MAP_READ|wgpu::BufferUsages::COPY_DST,mapped_at_creation:false});
        let positions=device.create_buffer(&wgpu::BufferDescriptor{label:Some("GPU particles"),size:u64::from(MAX_PARTICLES)*16,usage:wgpu::BufferUsages::STORAGE,mapped_at_creation:false});
        let uniform_entry=|visibility|wgpu::BindGroupLayoutEntry{binding:0,visibility,ty:wgpu::BindingType::Buffer{ty:wgpu::BufferBindingType::Uniform,has_dynamic_offset:false,min_binding_size:None},count:None};
        let storage_entry=|binding,visibility,read_only|wgpu::BindGroupLayoutEntry{binding,visibility,ty:wgpu::BindingType::Buffer{ty:wgpu::BufferBindingType::Storage{read_only},has_dynamic_offset:false,min_binding_size:None},count:None};
        let compute_layout=device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor{label:None,entries:&[uniform_entry(wgpu::ShaderStages::COMPUTE),storage_entry(1,wgpu::ShaderStages::COMPUTE,false)]});
        let render_layout=device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor{label:None,entries:&[uniform_entry(wgpu::ShaderStages::VERTEX),storage_entry(2,wgpu::ShaderStages::VERTEX,true)]});
        let compute_bind=device.create_bind_group(&wgpu::BindGroupDescriptor{label:None,layout:&compute_layout,entries:&[wgpu::BindGroupEntry{binding:0,resource:uniform.as_entire_binding()},wgpu::BindGroupEntry{binding:1,resource:positions.as_entire_binding()}]});
        let render_bind=device.create_bind_group(&wgpu::BindGroupDescriptor{label:None,layout:&render_layout,entries:&[wgpu::BindGroupEntry{binding:0,resource:uniform.as_entire_binding()},wgpu::BindGroupEntry{binding:2,resource:positions.as_entire_binding()}]});
        let compute_pipeline_layout=device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor{label:None,bind_group_layouts:&[&compute_layout],push_constant_ranges:&[]});
        let render_pipeline_layout=device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor{label:None,bind_group_layouts:&[&render_layout],push_constant_ranges:&[]});
        let compute=device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor{label:Some("particle compute"),layout:Some(&compute_pipeline_layout),module:&shader,entry_point:Some("simulate"),compilation_options:Default::default(),cache:None});
        let render=device.create_render_pipeline(&wgpu::RenderPipelineDescriptor{label:Some("particle render"),layout:Some(&render_pipeline_layout),vertex:wgpu::VertexState{module:&shader,entry_point:Some("vertex_main"),compilation_options:Default::default(),buffers:&[]},primitive:Default::default(),depth_stencil:None,multisample:Default::default(),fragment:Some(wgpu::FragmentState{module:&shader,entry_point:Some("fragment_main"),compilation_options:Default::default(),targets:&[Some(wgpu::ColorTargetState{format:config.format,blend:Some(wgpu::BlendState::ALPHA_BLENDING),write_mask:wgpu::ColorWrites::ALL})]}),multiview:None,cache:None});
        if let Some(error)=device.pop_error_scope().await { return Err(js_err(error)); }
        if failed.load(Ordering::SeqCst) { return Err(JsValue::from_str("GPU initialization failed")); }
        Ok(Self{canvas,surface,device,queue,config,uniform,completion,compute_bind,render_bind,compute,render,count:160,failed,first_complete:Arc::new(AtomicBool::new(false)),frame_pending:Arc::new(AtomicBool::new(false))})
    }
    pub fn set_count(&mut self,count:u32){self.count=particle_count(count);}
    pub fn resize(&mut self,width:u32,height:u32){let (w,h)=(dimension(width),dimension(height));if self.config.width==w && self.config.height==h{return} self.canvas.set_width(w);self.canvas.set_height(h);self.config.width=w;self.config.height=h;self.surface.configure(&self.device,&self.config);}
    pub fn healthy(&self)->bool { !self.failed.load(Ordering::SeqCst) }
    pub fn first_frame_complete(&self)->bool { self.healthy() && self.first_complete.load(Ordering::SeqCst) }
    pub fn frame_pending(&self)->bool { self.frame_pending.load(Ordering::SeqCst) }
    pub fn frame(&mut self,time:f32)->Result<bool,JsValue>{
        if !self.healthy() {return Err(JsValue::from_str("GPU device lost or validation error"));}
        if self.frame_pending() {return Ok(false);}
        let target=match self.surface.get_current_texture(){Ok(t)=>t,Err(wgpu::SurfaceError::Lost|wgpu::SurfaceError::Outdated)=>{self.surface.configure(&self.device,&self.config);return Ok(false)},Err(wgpu::SurfaceError::Timeout)=>return Ok(false),Err(e)=>return Err(js_err(e))};
        self.queue.write_buffer(&self.uniform,0,bytemuck::bytes_of(&Params{time,aspect:self.config.width as f32/self.config.height as f32,count:self.count,_pad:0}));
        let view=target.texture.create_view(&Default::default());let mut encoder=self.device.create_command_encoder(&Default::default());
        if self.count>0 {let mut pass=encoder.begin_compute_pass(&wgpu::ComputePassDescriptor{label:None,timestamp_writes:None});pass.set_pipeline(&self.compute);pass.set_bind_group(0,&self.compute_bind,&[]);pass.dispatch_workgroups(workgroups(self.count),1,1);}
        {let mut pass=encoder.begin_render_pass(&wgpu::RenderPassDescriptor{label:None,color_attachments:&[Some(wgpu::RenderPassColorAttachment{view:&view,resolve_target:None,ops:wgpu::Operations{load:wgpu::LoadOp::Clear(wgpu::Color{r:0.025,g:0.045,b:0.025,a:1.}),store:wgpu::StoreOp::Store}})],depth_stencil_attachment:None,timestamp_writes:None,occlusion_query_set:None});pass.set_pipeline(&self.render);pass.set_bind_group(0,&self.render_bind,&[]);pass.draw(0..6,0..self.count);}
        // wgpu 24's browser backend does not implement queue.on_submitted_work_done.
        // A mapped staging buffer gates each frame so queued GPU work stays bounded.
        encoder.copy_buffer_to_buffer(&self.uniform,0,&self.completion,0,4);
        self.frame_pending.store(true,Ordering::SeqCst);
        self.queue.submit(Some(encoder.finish()));target.present();
        let completion=self.completion.clone();
        let pending=Arc::clone(&self.frame_pending);
        let first=Arc::clone(&self.first_complete);
        let failed=Arc::clone(&self.failed);
        self.completion.slice(..).map_async(wgpu::MapMode::Read,move |result| {
            if result.is_ok() {
                first.store(true,Ordering::SeqCst);
                completion.unmap();
            } else {
                failed.store(true,Ordering::SeqCst);
            }
            pending.store(false,Ordering::SeqCst);
        });
        Ok(true)
    }
}
