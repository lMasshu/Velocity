import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { setTimeout as patienter } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const racine = fileURLToPath(new URL('../', import.meta.url));
const mobile = new URL('../mobile-ionic/', import.meta.url);
const npmCli = process.env.npm_execpath;
const interruption = new AbortController();

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => interruption.abort(new Error('Arrêt demandé.')));
}

function executer(
  programme,
  args,
  {
    env = process.env,
    entree,
    capturer = false,
    ignorerInterruption = false,
  } = {},
) {
  return new Promise((resolve, reject) => {
    const enfant = spawn(programme, args, {
      cwd: racine,
      env,
      signal: ignorerInterruption ? undefined : interruption.signal,
      stdio: [
        entree ? 'pipe' : 'ignore',
        capturer ? 'pipe' : 'inherit',
        'inherit',
      ],
    });
    let sortie = '';

    if (capturer)
      enfant.stdout
        .setEncoding('utf8')
        .on('data', (texte) => (sortie += texte));
    if (entree) {
      enfant.stdin.on('error', reject);
      enfant.stdin.end(entree);
    }

    enfant.on('error', reject);
    enfant.on('close', (code, signal) => {
      if (code === 0) resolve(sortie.trim());
      else
        reject(
          new Error(`${programme} a échoué (${signal ?? `code ${code}`}).`),
        );
    });
  });
}

async function npm(libelle, args, options) {
  console.log(`\nVérification : ${libelle}`);
  try {
    await executer(process.execPath, [npmCli, ...args], options);
  } catch (erreur) {
    throw new Error(`Étape en échec : ${libelle}.`, { cause: erreur });
  }
}

async function attendrePostgis(conteneur) {
  for (let tentative = 0; tentative < 45; tentative++) {
    try {
      await executer('docker', [
        'exec',
        conteneur,
        'pg_isready',
        '-q',
        '-h',
        '127.0.0.1',
        '-U',
        'stride_test',
        '-d',
        'stride_test',
      ]);
      return;
    } catch (erreur) {
      interruption.signal.throwIfAborted();
      if (tentative === 44)
        throw new Error('La base de recette PostGIS est indisponible.', {
          cause: erreur,
        });
      await patienter(1000, undefined, { signal: interruption.signal });
    }
  }
}

async function verifierApiAvecPostgis() {
  console.log('\nDémarrage de la base PostGIS jetable.');
  const motDePasse = randomBytes(18).toString('hex');
  const conteneur = await executer(
    'docker',
    [
      'run',
      '--detach',
      '--rm',
      '--label',
      'stride-quest.recette=postgis',
      '--publish',
      '127.0.0.1::5432',
      '--env',
      'POSTGRES_USER=stride_test',
      '--env',
      'POSTGRES_DB=stride_test',
      '--env',
      'POSTGRES_PASSWORD',
      'postgis/postgis:16-3.4',
    ],
    {
      capturer: true,
      ignorerInterruption: true,
      env: { ...process.env, POSTGRES_PASSWORD: motDePasse },
    },
  );

  try {
    await attendrePostgis(conteneur);
    const liaison = await executer('docker', ['port', conteneur, '5432/tcp'], {
      capturer: true,
    });
    if (!/^127\.0\.0\.1:[1-9]\d*$/.test(liaison)) {
      throw new Error('Le port local de la base de recette est introuvable.');
    }

    await executer(
      'docker',
      [
        'exec',
        '-i',
        conteneur,
        'psql',
        '-q',
        '-v',
        'ON_ERROR_STOP=1',
        '-U',
        'stride_test',
        '-d',
        'stride_test',
      ],
      {
        entree: await readFile(
          new URL('../database/init.sql', import.meta.url),
        ),
      },
    );
    await npm('tests API avec PostGIS', ['run', 'api:test'], {
      env: {
        ...process.env,
        TEST_DATABASE_URL: `postgresql://stride_test:${motDePasse}@${liaison}/stride_test`,
      },
    });
  } finally {
    await executer('docker', ['stop', conteneur], {
      capturer: true,
      ignorerInterruption: true,
    });
  }
}

async function verifierCypress() {
  const charger = createRequire(new URL('package.json', mobile));
  const { preview } = await import(pathToFileURL(charger.resolve('vite')).href);
  const serveur = await preview({
    root: fileURLToPath(mobile),
    preview: { host: '127.0.0.1', port: 0, proxy: {} },
  });

  try {
    const { port } = serveur.httpServer.address();
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;

    await npm(
      'Cypress avec API simulée',
      [
        '--prefix',
        'mobile-ionic',
        'run',
        'test.e2e',
        '--',
        '--browser',
        'chrome',
        '--config',
        `baseUrl=http://127.0.0.1:${port},excludeSpecPattern=**/recette-*.cy.ts`,
      ],
      { env },
    );
  } finally {
    await serveur.close();
  }
}

async function verifier(recette) {
  await npm('formatage Prettier', [
    '--prefix',
    'mobile-ionic',
    'run',
    'format:check',
  ]);
  await npm('lint', ['run', 'lint']);
  await npm('tests frontend', [
    '--prefix',
    'mobile-ionic',
    'run',
    'test.unit',
    '--',
    '--run',
  ]);
  // Le build de l'API exclut les tests : ce typage les vérifie, comme Vitest les compile.
  await npm('typage des tests API', ['run', 'api:typecheck']);

  if (recette) {
    await verifierApiAvecPostgis();
  } else {
    const env = { ...process.env };
    delete env.TEST_DATABASE_URL;
    await npm('tests unitaires API', ['run', 'api:test'], { env });
  }

  await npm('build frontend', ['run', 'build']);
  await npm('build API', ['run', 'api:build']);

  if (recette) await verifierCypress();
}

try {
  const options = process.argv.slice(2);
  const recette = options.length === 1 && options[0] === '--recette';
  if (!npmCli || (options.length && !recette)) {
    throw new Error('Utilisation : npm run check [-- --recette]');
  }

  await verifier(recette);
  console.log('\nFormatage, lint, tests Vitest et builds réussis.');
  console.log(
    recette
      ? 'PostGIS et Cypress réussis.'
      : 'PostGIS et Cypress ignorés. Utiliser npm run check -- --recette pour les lancer.',
  );
} catch (erreur) {
  console.error(
    `\nValidation interrompue. ${interruption.signal.reason?.message ?? erreur.message}`,
  );
  process.exitCode = 1;
}
