struct Params { time:f32, aspect:f32, count:u32, pad:u32, }
@group(0) @binding(0) var<uniform> p:Params;
@group(0) @binding(1) var<storage,read_write> simulated:array<vec4f>;
@group(0) @binding(2) var<storage,read> particles:array<vec4f>;
@compute @workgroup_size(64)
fn simulate(@builtin(global_invocation_id) id:vec3u) {
 if(id.x>=p.count){return;}
 let i=f32(id.x);let cluster=f32(id.x%4u);
 let angle=i*2.399963+p.time*(0.12+cluster*0.025);
 let radius=0.24+0.59*sqrt((i+0.5)/max(1.0,f32(p.count)));
 let wave=sin(i*0.42+p.time*0.55)*0.09;
 simulated[id.x]=vec4f(cos(angle)*(radius+wave),sin(angle)*(radius+wave)*0.85,cluster,0.004+0.007*(0.5+0.5*sin(i*1.7+p.time)));
}
struct Out { @builtin(position) pos:vec4f, @location(0) uv:vec2f, @location(1) cluster:f32, }
@vertex fn vertex_main(@builtin(vertex_index) v:u32,@builtin(instance_index) i:u32)->Out {
 let corners=array<vec2f,6>(vec2f(-1.,-1.),vec2f(1.,-1.),vec2f(-1.,1.),vec2f(-1.,1.),vec2f(1.,-1.),vec2f(1.,1.));
 let q=particles[i];let uv=corners[v];let aspect=max(p.aspect,0.1);
 var result:Out;result.pos=vec4f((q.x+uv.x*q.w*3.)/max(aspect,1.),(q.y+uv.y*q.w*3.)*min(aspect,1.),0.,1.);result.uv=uv;result.cluster=q.z;return result;
}
@fragment fn fragment_main(frag:Out)->@location(0) vec4f {
 let d=length(frag.uv);let glow=1.-smoothstep(0.,1.,d);
 let col=mix(vec3f(0.35,0.72,0.45),vec3f(0.82,1.,0.34),frag.cluster/3.);
 return vec4f(col,glow);
}
