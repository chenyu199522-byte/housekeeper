'use strict';
const {dimensions} = require('./artwork/format.cjs');
const prefix = 'data:image/png;base64,';

// Decode only a bounded, static PNG. Paths and URLs never reach native APIs.
function decodeIcon(value, nativeImage) {
  if (!value.startsWith(prefix)) return;
  const payload = value.slice(prefix.length);
  const bytes = Buffer.from(payload, 'base64');
  if (bytes.toString('base64') !== payload) return;
  const size = dimensions('png', bytes);
  if (!size || size.some(n => n < 1 || n > 256)) return;
  const image = nativeImage.createFromBuffer(bytes);
  if (image.isEmpty()) return;
  const actual = image.getSize();
  if (actual.width === size[0] && actual.height === size[1]) return image;
}

// Renderer settings own persistence. A selected image takes priority over
// artwork previews, even when the tray has not yet been created.
function createAppIdentity({nativeImage, defaultIcon, onChange}) {
  let name = 'Housekeeper', selected = '', image, artwork;
  const currentIcon = () => image ?? artwork ?? defaultIcon;
  return {
    get name() { return name; },
    get menuName() { return name.replaceAll('&', '&&'); },
    get icon() { return currentIcon(); },
    setArtwork(icon) {
      artwork = icon;
      if (!image) onChange({icon:currentIcon()});
    },
    set(input) {
      if (!input || Array.isArray(input) || typeof input.name !== 'string' ||
          typeof input.icon !== 'string' || input.name.length > 24 || input.icon.length > 400000 ||
          /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u.test(input.name)) return false;
      const next = input.name.trim() || 'Housekeeper';
      const changedIcon = selected !== input.icon;
      const changedName = name !== next;
      if (!changedIcon && !changedName) return true;
      if (changedIcon) {
        let decoded;
        if (input.icon) {
          try { decoded = decodeIcon(input.icon, nativeImage); }
          catch { return false; }
          if (!decoded) return false;
        }
        image = decoded;
        selected = input.icon;
      }
      name = next;
      onChange({name:changedName ? name : undefined, icon:changedIcon ? currentIcon() : undefined});
      return true;
    },
  };
}

module.exports = {createAppIdentity};
