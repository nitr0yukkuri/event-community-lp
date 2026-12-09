pub const MAX_PARTICLES: u32 = 1024;
pub fn particle_count(count: u32) -> u32 { count.min(MAX_PARTICLES) }
pub fn workgroups(count: u32) -> u32 { particle_count(count).div_ceil(64) }
pub fn dimension(value: u32) -> u32 { value.clamp(1, 1920) }

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn caps_count() { assert_eq!(particle_count(0),0); assert_eq!(particle_count(160),160); assert_eq!(particle_count(u32::MAX),1024); }
    #[test] fn dispatch_rounds_up() { for (n,w) in [(0,0),(1,1),(64,1),(65,2),(160,3),(1025,16)] { assert_eq!(workgroups(n),w); } }
    #[test] fn bounds_dimensions() { assert_eq!(dimension(0),1); assert_eq!(dimension(800),800); assert_eq!(dimension(u32::MAX),1920); }
}

#[cfg(target_arch = "wasm32")]
mod web;
#[cfg(target_arch = "wasm32")]
pub use web::Renderer;
