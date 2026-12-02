/**
 * Reads the human-readable model title from a VRM/GLB JSON chunk without
 * loading the geometry. Used only for local labels and prompt identity.
 */
export function vrmMetadataTitle(bytes: Uint8Array): string | null {
  if (bytes.byteLength < 20) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint32(0, true) !== 0x46546c67) return null // 'glTF'
  const jsonLength = view.getUint32(12, true)
  if (view.getUint32(16, true) !== 0x4e4f534a) return null // 'JSON'
  const end = 20 + jsonLength
  if (end > bytes.byteLength) return null
  try {
    const text = new TextDecoder().decode(bytes.subarray(20, end))
    const json = JSON.parse(text) as {
      extensions?: {
        VRM?: { meta?: { title?: unknown } }
        VRMC_vrm?: { meta?: { name?: unknown } }
      }
    }
    const meta = json.extensions?.VRMC_vrm?.meta ?? json.extensions?.VRM?.meta
    const title = meta && typeof meta === 'object'
      ? ('name' in meta ? meta.name : 'title' in meta ? meta.title : undefined)
      : undefined
    return typeof title === 'string' && title.trim() ? title.trim() : null
  } catch {
    return null
  }
}
