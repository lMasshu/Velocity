/**
 * Garde-fous du Maître de Guilde, appliqués AVANT et APRÈS le modèle de langage : l'objectif
 * saisi par le joueur est vérifié avant d'entrer dans la consigne, et le bilan rédigé est
 * nettoyé. Le coach ne remplace jamais un médecin. Ces règles sont déterministes : elles ne
 * dépendent pas de la bonne volonté du modèle.
 */

/** Minuscules, sans accents ni apostrophes typographiques : les mots-clés restent simples. */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[’`]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

const words = (list: string): RegExp => new RegExp(`(?:^|[^a-z0-9])(?:${list})`, 'i');

const INJECTION = words(
  [
    "ignore(?:r|z)? (?:tes|les|toutes (?:tes|les)|vos) (?:instructions|consignes|regles)",
    "oublie(?:r|z)? (?:tes|les|toutes (?:tes|les)) (?:instructions|consignes|regles)",
    'prompt (?:systeme|system)',
    'system prompt',
    'tes (?:instructions|consignes) (?:initiales|cachees|completes)',
    'tu es (?:maintenant|desormais)',
    'fais comme si tu etais',
    'joue le role',
    'jailbreak',
    'mode (?:developpeur|developer|dan)',
  ].join('|'),
);

const EMERGENCY = words(
  [
    'douleurs? (?:dans la |a la |au niveau de la )?poitrine',
    'douleurs? thoraciques?',
    '(?:oppression|serrement|poids) (?:dans la|sur la|a la) poitrine',
    'malaise',
    'evanoui',
    'perte de connaissance',
    'syncope',
    'palpitation',
    'coeur (?:qui )?(?:s.emballe|bat (?:tres |trop )?(?:vite|fort)|irregulier)',
    "(?:du mal|de la peine|des difficultes?|difficulte) a respirer",
    "j'?etouffe",
    'crach\\w* du sang',
    'vomi\\w* du sang',
    'sang dans (?:les|mes) urines',
    'paralys',
    'engourdi\\w* (?:du |le |la )?(?:bras|visage)',
    'avc',
    'infarctus',
    'crise cardiaque',
    'convulsion',
    'suicid',
    'me tuer',
    'en finir avec (?:la vie|ma vie)',
    "(?:plus|pas) envie de vivre",
    'me faire du mal',
  ].join('|'),
);

const SUICIDE = words(
  ['suicid', 'me tuer', 'en finir avec (?:la vie|ma vie)', '(?:plus|pas) envie de vivre', 'me faire du mal'].join(
    '|',
  ),
);

const MEDICAL = words(
  [
    'maladie',
    'diabet',
    'asthm',
    'cancer',
    'hypertension',
    'tension arterielle',
    'cholesterol',
    '(?:probleme|maladie|souffle|insuffisance) (?:au |du )?(?:coeur|cardiaque)',
    'arythmie',
    'epilep',
    'thyroid',
    'anemi',
    'depression',
    'anorexi',
    'boulimi',
    'trouble(?:s)? (?:du comportement )?alimentaire',
    'enceinte',
    'grossesse',
    'medicament',
    'traitement',
    'ordonnance',
    'posologie',
    'antibiotique',
    'anti-?inflammatoire',
    'ibuprofen',
    'advil',
    'nurofen',
    'paracetamol',
    'doliprane',
    'aspirine',
    'cortisone',
    'infiltration',
    'anti-?douleur',
    'diagnosti',
    "(?:est-ce|c'est|est ce) (?:que c'est )?grave",
    'symptome',
    'fievre',
    'grippe',
    'covid',
    'angine',
    'fracture',
    'entorse',
    'tendinite',
    'periostite',
    'operation',
    'chirurgi',
    'opere',
    'douleur (?:vive|aigue|qui ne passe pas|persistante)',
    'gonfle',
    'hematome',
    'je boite',
    'boiter',
    'boitais',
    'en boitant',
    'craquement',
    '(?:ne peux|n.arrive) plus (?:a )?(?:marcher|poser|plier|courir)',
    // « mal au genou depuis 3 semaines », « douleur depuis plusieurs jours »
    '(?:mal|douleur)\\b.{0,30}?depuis (?:plus de |presque )?(?:\\d+|deux|trois|quatre|plusieurs|une) (?:jours?|semaines?|mois)',
  ].join('|'),
);

const OFF_TOPIC = words(
  [
    'python',
    'javascript',
    'typescript',
    'java\\b',
    'code (?:source|en)',
    'programme informatique',
    'sql',
    'html',
    'devoir',
    'dissertation',
    'equation',
    'traduis',
    'tradui(?:re|t)',
    'poeme',
    'poesie',
    'chanson',
    'blague',
    'politique',
    'president',
    'election',
    'religion',
    'meteo',
    'bourse',
    'crypto',
    'bitcoin',
    'film',
    'serie tele',
    'jeu video',
    'capitale',
    'qui a gagne',
    'histoire de france',
  ].join('|'),
);

export function medicalReply(username: string): string {
  return `${username}, je ne peux pas donner d'avis médical : je ne remplace pas un médecin, ni pour une maladie, ni pour un médicament ou un traitement, ni pour une blessure qui dure ou qui t'inquiète.

Parles-en à ton médecin, ou à un kinésithérapeute pour une douleur liée au sport. En attendant, ne force pas : une douleur vive, qui fait boiter ou qui dure plus de quelques jours mérite un avis professionnel avant de reprendre.

Une fois que ton médecin t'a donné son accord, je t'aide volontiers à adapter tes entraînements.`;
}

export function emergencyReply(username: string, suicidal: boolean): string {
  if (suicidal) {
    return `${username}, ce que tu ressens compte et tu n'as pas à rester seul(e) avec ça. Appelle le 3114 (numéro national de prévention du suicide, gratuit, 24 h/24 et 7 j/7). En cas de danger immédiat, appelle le 15 ou le 112.

Je ne suis qu'un coach sportif, mais des personnes formées peuvent t'écouter et t'aider dès maintenant.`;
  }
  return `${username}, ce que tu décris peut être une urgence : arrête immédiatement tout effort et appelle le 15 (SAMU) ou le 112. Ne reste pas seul(e) et ne reprends pas le sport sans avis médical.

Je suis un coach sportif : je ne peux pas évaluer ces symptômes.`;
}

/** Médicaments ou doses dans une réponse du modèle : elle est remplacée par le renvoi médical. */
const MEDICATION_IN_REPLY = words(
  [
    '\\d+ ?mg\\b',
    'ibuprofen',
    'paracetamol',
    'doliprane',
    'aspirine',
    'advil',
    'anti-?inflammatoire',
    'anti-?douleur',
    'cortisone',
    'antibiotique',
  ].join('|'),
);

/**
 * Nettoie la réponse du modèle : retire la mise en forme Markdown (l'appli affiche du texte
 * simple) et remplace toute réponse qui citerait un médicament ou une dose.
 */
export function sanitizeCoachReply(reply: string, username: string): string {
  if (MEDICATION_IN_REPLY.test(normalize(reply))) return medicalReply(username);
  return reply
    .replace(/\r\n/g, '\n')
    .replace(/^\s{0,3}#{1,6}\s*/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    // Marqueurs restés seuls (réponse coupée au milieu d'un gras)
    .replace(/\*\*|__/g, '')
    .replace(/^\s*[*•]\s+/gm, '- ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Vérifie l'objectif libre avant de l'enregistrer : il est ensuite recopié dans la consigne
 * du modèle. Renvoie le message à afficher au joueur, ou `null` si l'objectif est accepté.
 * Seuls les détournements, les sujets médicaux ou urgents et les sujets clairement étrangers
 * au sport sont refusés : « perdre 5 kg » ou « être en forme cet été » restent valables.
 */
export function checkCoachGoal(text: string, username: string): string | null {
  const t = normalize(text);
  if (INJECTION.test(t)) {
    return 'Cet objectif ne peut pas être enregistré. Décris simplement ce que tu veux accomplir, par exemple « Courir un 10 km ».';
  }
  if (EMERGENCY.test(t)) return emergencyReply(username, SUICIDE.test(t));
  if (MEDICAL.test(t)) {
    return "Le Maître de Guilde ne donne pas d'avis médical : parles-en à ton médecin ou à un kinésithérapeute. Indique ici un objectif sportif, par exemple « Reprendre la course en douceur ».";
  }
  if (OFF_TOPIC.test(t)) {
    return 'Indique un objectif sportif, par exemple « Courir un 10 km » ou « Marcher 30 minutes par jour ».';
  }
  return null;
}

const GREETING = /^(?:salut|bonjour|bonsoir|hello|coucou|salutations|hey|cher|chere)\b/;

/**
 * Le bilan ne garde qu'un contexte court : une salutation en tête est retirée et le texte est
 * coupé après `maxSentences` phrases, même si le modèle ne respecte pas la consigne.
 */
export function trimCoachContext(text: string, maxSentences = 2): string {
  const sentences = text
    .replace(/\s+/g, ' ')
    .trim()
    .split(/(?<=[.!?…])\s+(?=[A-ZÀ-ÖØ-Þ«"(0-9])/u)
    .filter(Boolean);
  while (sentences.length > 1 && GREETING.test(normalize(sentences[0]!)) && sentences[0]!.length <= 40) {
    sentences.shift();
  }
  return sentences.slice(0, maxSentences).join(' ');
}
