// App de PlanMark para Play Store (nº 269): Trusted Web Activity, abre la web publicada a pantalla completa con Chrome.
// Uso: npm run android:play -- app.midominio.pe pe.midominio.app
// Necesita JDK 17+, Gradle 8.13+ y el SDK de Android 36 en ANDROID_HOME, y la clave de subida:
//   PLAY_KEYSTORE=<archivo fuera del repositorio>  PLAY_KEYSTORE_PASSWORD=<su contraseña>  (si el archivo no existe, se crea)
// Resultado: android/PlanMark-play-v<NN>.aab (el que se sube a Play Console) y .apk (para probarlo antes en un teléfono).
import { copyFileSync, existsSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve, relative } from 'node:path';
import { ROOT, read } from './project.mjs';

const [host, pkg] = process.argv.slice(2);
const stop = (m) => {
  console.error(m);
  process.exit(1);
};
if (!/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(host || '')) stop('Falta la dirección, sin https:// (p. ej. app.midominio.pe)');
if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(pkg || '')) stop('Falta el nombre de paquete (p. ej. pe.midominio.app). Una vez publicada la app ya no se puede cambiar.');
const { PLAY_KEYSTORE, PLAY_KEYSTORE_PASSWORD: pass } = process.env;
if (!PLAY_KEYSTORE || !pass || pass.length < 12) stop('Faltan PLAY_KEYSTORE y PLAY_KEYSTORE_PASSWORD (12 caracteres o más).');
const keystore = resolve(PLAY_KEYSTORE);
if (!relative(ROOT, keystore).startsWith('..')) stop('La clave de subida debe estar fuera del repositorio, que es público.');
const env = { ...process.env, PLAY_KEYSTORE: keystore, ANDROID_HOME: process.env.ANDROID_HOME || '/opt/android-sdk' };
if (!existsSync(keystore)) {
  execFileSync('keytool', ['-genkeypair', '-keystore', keystore, '-storepass:env', 'PLAY_KEYSTORE_PASSWORD', '-keypass:env', 'PLAY_KEYSTORE_PASSWORD', '-alias', 'planmark',
    '-keyalg', 'RSA', '-keysize', '4096', '-validity', '10950', '-dname', 'CN=PlanMark, O=PlanMark, C=PE'], { stdio: ['ignore', 'ignore', 'inherit'], env });
  console.log(`Clave de subida creada en ${keystore}. Guárdala con su contraseña en un gestor de contraseñas: hace falta para cada versión.`);
}
const cwd = join(ROOT, 'android/play');
const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
const net = proxy ? [`-Dhttps.proxyHost=${new URL(proxy).hostname}`, `-Dhttps.proxyPort=${new URL(proxy).port || 80}`, '-Dhttp.nonProxyHosts=localhost|127.0.0.1'] : [];
execFileSync('gradle', ['--no-daemon', '-q', ...net, `-Pplanmark.host=${host}`, `-Pplanmark.package=${pkg}`, 'bundleRelease', 'assembleRelease', 'lintVitalRelease'], { cwd, stdio: 'inherit', env });
const version = JSON.parse(read('package.json')).version.split('.')[1];
for (const [from, ext] of [['bundle/release/app-release.aab', 'aab'], ['apk/release/app-release.apk', 'apk']]) {
  const out = join(ROOT, 'android', `PlanMark-play-v${version}.${ext}`);
  copyFileSync(join(cwd, 'app/build/outputs', from), out);
  console.log(`${out} · ${(statSync(out).size / 1048576).toFixed(1)} MB`);
}
const info = execFileSync('keytool', ['-list', '-v', '-keystore', keystore, '-storepass:env', 'PLAY_KEYSTORE_PASSWORD', '-alias', 'planmark'], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
console.log(`Huella de la clave de subida (va en ANDROID_HUELLA junto con la que da Play Console):\n${/SHA256:\s*([0-9A-F:]+)/.exec(info)?.[1]}`);
