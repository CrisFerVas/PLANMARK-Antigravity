// Portada de un proyecto (nº 271): imagen a pantalla completa del inicio y del Panel. Es la foto elegida por el usuario
// (`project.coverId`) o, si no hay, su plano dibujado como un plano azul (líneas claras sobre azul marino). De sus colores sale la luz ambiental.
import { db, fileUrl, saveFile, deleteFile } from '../core/db.js';
import { pickFiles, toast } from '../core/ui.js';
import { logError } from '../core/errors.js';
import { whenCalm } from '../core/perf.js';
import { sheetPreview } from '../plans/sheetpreview.js';

const MAX_SIDE = 2400; // px: cubre la pantalla de un teléfono y de un PC sin pesar como la foto original
const SAMPLE = { tall: 'icons/portada-v.webp', wide: 'icons/portada-h.webp' }; // Torre Mirador, dibujada con su propio modelo 3D

/** Hueco de la portada: va dentro de `.cover`, y `paintCover` lo rellena. */
export const coverHTML = () => '<div class="scene" aria-hidden="true"><div class="scene-img"></div></div>';

const loadImage = (src) => new Promise((resolve, reject) => {
  const img = new Image();
  img.onload = () => resolve(img);
  img.onerror = () => reject(new Error('No se pudo leer la imagen'));
  img.src = src;
});

const blueprints = new Map(); // fileId → lienzo ya dibujado (el último de cada plano)
/** Plano en azul: se invierte, se deja en un solo tono y se le suma el azul marino. */
function blueprint(source, w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true }); // en memoria normal: Android puede vaciar la gráfica (nº 264)
  const layer = (mode, color) => {
    g.globalCompositeOperation = mode;
    g.fillStyle = color;
    g.fillRect(0, 0, w, h);
  };
  layer('source-over', '#fff');
  g.drawImage(source, 0, 0, w, h);
  layer('difference', '#fff');
  layer('saturation', '#000');
  layer('multiply', '#6f9fe0');
  layer('lighter', '#0a2a5c');
  return c;
}

/** Colores de la luz ambiental: media de las zonas vivas de la foto, arriba y abajo. */
function ambient(img) {
  const c = document.createElement('canvas');
  c.width = c.height = 12;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, 12, 12);
  const { data } = g.getImageData(0, 0, 12, 12);
  const mean = (from, to) => {
    let r = 0, gr = 0, b = 0, sum = 0;
    for (let i = from * 48; i < to * 48; i += 4) {
      const max = Math.max(data[i], data[i + 1], data[i + 2]), min = Math.min(data[i], data[i + 1], data[i + 2]);
      const weight = 1 + (max - min) * (max / 255);
      r += data[i] * weight;
      gr += data[i + 1] * weight;
      b += data[i + 2] * weight;
      sum += weight;
    }
    // Siempre con el mismo brillo: una foto oscura también da luz
    const k = 200 / Math.max(r, gr, b, sum) * sum;
    return [r, gr, b].map((v) => Math.min(255, Math.round((v / sum) * k))).join(' ');
  };
  return [mean(2, 8), mean(0, 4)];
}

function show(scene, node, className) {
  if (!scene.isConnected) return;
  const box = scene.querySelector('.scene-img');
  box.className = `scene-img ${className}`;
  box.replaceChildren(node);
}

function light(scene, colors) {
  const root = scene.closest('.lux');
  if (!root) return;
  ['--glow-a', '--glow-b'].forEach((name, i) => (colors ? root.style.setProperty(name, colors[i]) : root.style.removeProperty(name)));
}

/** Pone la portada de `project` en `scene`. `sheet`: plano que se usa si el proyecto no tiene foto. */
export async function paintCover(scene, project, sheet) {
  try {
    const tall = window.innerHeight > window.innerWidth;
    const src = project.coverId ? await fileUrl(project.coverId) : project.sample === 'torre3d' ? SAMPLE[tall ? 'tall' : 'wide'] : '';
    if (src) {
      const img = await loadImage(src);
      img.alt = '';
      show(scene, img, 'scene-photo');
      light(scene, ambient(img));
      return;
    }
    light(scene, null);
    if (!sheet) return scene.querySelector('.scene-img').replaceChildren();
    const done = blueprints.get(sheet.fileId);
    if (done?.width) return show(scene, done, 'scene-plan');
    const thumb = await fileUrl(sheet.thumbId || sheet.fileId);
    if (thumb) {
      const img = await loadImage(thumb);
      show(scene, blueprint(img, img.naturalWidth, img.naturalHeight), 'scene-plan');
    }
    // Después, con la pantalla quieta, a tamaño de pantalla (solo si el plano ya está en el dispositivo: no se descarga para esto)
    if (!sheet.width || !(await db.get('files', sheet.fileId))?.blob) return;
    await whenCalm(300);
    if (!scene.isConnected) return;
    const view = await sheetPreview(sheet, window.innerWidth, Math.max(200, window.innerHeight - 110)).promise;
    if (!view?.width) return;
    const c = blueprint(view, view.width, view.height);
    blueprints.clear(); // solo uno en memoria
    blueprints.set(sheet.fileId, c);
    show(scene, c, 'scene-plan');
  } catch (err) {
    logError('Portada del proyecto')(err);
  }
}

/** Elegir la foto de portada: se guarda reducida y sustituye a la anterior. Devuelve el proyecto, o null si no se eligió. */
export async function pickCover(project) {
  const [file] = await pickFiles({ accept: 'image/*' });
  if (!file) return null;
  let bmp;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    toast('Ese archivo no es una foto que se pueda abrir', 'error');
    return null;
  }
  const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.86));
  if (!blob) throw new Error('No se pudo preparar la foto');
  return setCover(project, await saveFile(project.id, blob, 'Portada.jpg'));
}

/** Cambia (o quita, sin `coverId`) la portada y borra la foto anterior. */
export async function setCover(project, coverId = null) {
  const fresh = (await db.get('projects', project.id)) || project;
  const old = fresh.coverId;
  const next = { ...fresh, coverId, updatedAt: Date.now() };
  await db.put('projects', next);
  if (old && old !== coverId) await deleteFile(old).catch(logError('Portada anterior'));
  return next;
}
