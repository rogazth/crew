let fast: boolean | null = null;

/** Whether this computer draws with a graphics card. Where the processor plays one, as in a virtual machine, plain text is far lighter. */
export function drawsFast(): boolean {
  fast ??= look();
  return fast;
}

function look(): boolean {
  const gl = document.createElement("canvas").getContext("webgl2");
  if (!gl) return false;
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return !/swiftshader|llvmpipe|softpipe|software/i.test(name);
}
