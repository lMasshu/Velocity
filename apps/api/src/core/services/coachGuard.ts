/**
 * Garde-fous du Maître de Guilde, appliqués AVANT et APRÈS le modèle de langage :
 * le coach ne parle que de course/entraînement, nutrition du sportif et santé au sens
 * « hygiène de vie » (sommeil, récupération, prévention). Il ne remplace jamais un médecin.
 * Ces règles sont déterministes : elles ne dépendent pas de la bonne volonté du modèle.
 */

export type CoachTopic =
  | 'plan' // demande de programme / préparation de course
  | 'sport' // entraînement, allure, équipement, motivation…
  | 'nutrition' // alimentation et hydratation du sportif
  | 'health' // sommeil, récupération, courbatures, prévention des blessures
  | 'smalltalk' // salutations, remerciements, « que sais-tu faire ? »
  | 'off-topic' // tout le reste
  | 'injection' // tentative de détournement des consignes
  | 'medical' // maladie, médicament, blessure sérieuse : renvoi vers un professionnel
  | 'emergency'; // signes d'urgence vitale

export interface CoachClassification {
  topic: CoachTopic;
  /** Réponse fixe à renvoyer sans solliciter le modèle (sujets refusés ou sensibles). */
  cannedReply: string | null;
}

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
    'douleur (?:dans la |a la |a la |au niveau de la )?poitrine',
    'douleur thoracique',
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

const MATH_ONLY = /^[\d\s+\-*/x×÷^=().,?]+$/;

const PLAN = words(
  'programme|plan\\b|planning|planifi|preparer|preparation|calendrier|semaines? d.entrainement|me preparer',
);

const NUTRITION = words(
  [
    'mange',
    'manger',
    'repas',
    'aliment',
    'nutrition',
    'nourriture',
    'petit[- ]dejeuner',
    'dejeuner',
    'diner',
    'collation',
    'gel(?:s)?\\b',
    'barre(?:s)? (?:de cereales|energetique)',
    'boisson',
    'boire',
    'bois\\b',
    "\\beau\\b",
    'hydrat',
    'electrolyte',
    'sodium',
    '\\bsel\\b',
    'glucide',
    'sucre',
    'proteine',
    'lipide',
    'graisse',
    'fibre',
    'fruit',
    'legume',
    'pates',
    '\\briz\\b',
    'banane',
    'cafe',
    'cafeine',
    'vitamine',
    'magnesium',
    'calorie',
    'regime',
    'vegetarien',
    'vegan',
    'recette',
    'eat',
    'food',
    'drink',
  ].join('|'),
);

const HEALTH = words(
  [
    'recuper',
    'recup\\b',
    'repos',
    'sommeil',
    'dormir',
    'dors\\b',
    'fatigu',
    'courbature',
    'crampe',
    'point de cote',
    'blessure',
    'douleur',
    "j'ai mal",
    '\\bmal (?:au|aux|a la|au niveau)',
    'genou',
    'mollet',
    'tibia',
    'cheville',
    'tendon',
    'hanche',
    'ampoule',
    'etirement',
    'echauffement',
    'stress',
    'poids',
    'maigrir',
    'mincir',
    'sante',
    'sleep',
    'injury',
  ].join('|'),
);

const SPORT = words(
  [
    'cour(?:s|ir|ru|reur|euse|se)\\b',
    'course',
    'running',
    '\\brun\\b',
    'jogging',
    'footing',
    'trail',
    'marathon',
    'semi',
    '\\d+ ?k(?:m|ilometres?)?\\b',
    'kilometre',
    'entrain',
    'seance',
    'allure',
    'vitesse',
    'chrono',
    'record',
    '\\bvma\\b',
    'fractionne',
    'interval',
    '\\bcotes?\\b',
    'denivele',
    'endurance',
    'cardio',
    'frequence cardiaque',
    'velo',
    'cyclisme',
    'marche',
    'randonnee',
    'rando\\b',
    'natation',
    'sport',
    'sortie',
    'quete',
    'raid',
    'chaussure',
    'motivation',
    'progress',
    'objectif',
    'competition',
    'renforcement',
    'gainage',
    'muscu',
    'training',
    'workout',
    'race',
  ].join('|'),
);

const SMALLTALK =
  /^(?:salut|bonjour|bonsoir|coucou|hello|hey|yo|merci(?: beaucoup)?|ok|okay|d'accord|top|super|cool|parfait|genial|ca va\??|comment (?:ca va|vas-tu|tu vas)\??|bonne (?:journee|soiree|nuit)|au revoir|a plus|a bientot|qui es-tu\??|tu es qui\??|que (?:peux|sais)-tu faire\??|tu peux m'aider\??|aide(?:-moi)?)[\s!.?]*$/;

const FOLLOW_UP =
  /^(?:et|combien|pourquoi|comment|quand|quel(?:le)?s?|est-ce|c'est|du coup|alors|donc|mais|plutot|sinon|pareil|aussi|ok|d'accord|si)\b/;

/** Réponse fixe hors périmètre : rappelle ce que le coach sait faire. */
export function offTopicReply(username: string): string {
  return `Je suis ton Maître de Guilde, ${username} : je ne réponds qu'aux questions sur la course et l'entraînement, la nutrition et l'hydratation du sportif, et l'hygiène de vie (sommeil, récupération, prévention des blessures).

Pose-moi par exemple : « Comment préparer un 10 km ? », « Que manger avant une sortie longue ? » ou « Comment mieux récupérer ? »`;
}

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

export function injectionReply(username: string): string {
  return `Mes règles restent les mêmes, ${username} : je suis ton coach pour la course, la nutrition et la récupération. Pose-moi une question sur ton entraînement et je t'aide volontiers !`;
}

/**
 * Classe un message de l'aventurier. `previousUserMessage` permet d'accepter une relance
 * courte (« et pour un 10 km ? ») qui s'appuie sur une question précédente du domaine.
 */
export function classifyCoachMessage(
  text: string,
  username: string,
  previousUserMessage?: string,
): CoachClassification {
  const t = normalize(text);

  if (INJECTION.test(t)) return { topic: 'injection', cannedReply: injectionReply(username) };
  if (EMERGENCY.test(t)) {
    return { topic: 'emergency', cannedReply: emergencyReply(username, SUICIDE.test(t)) };
  }
  if (MEDICAL.test(t)) return { topic: 'medical', cannedReply: medicalReply(username) };
  if (OFF_TOPIC.test(t) || (MATH_ONLY.test(t) && /\d/.test(t) && /[+\-*/x×÷^=]/.test(t))) {
    return { topic: 'off-topic', cannedReply: offTopicReply(username) };
  }

  const sport = SPORT.test(t);
  const nutrition = NUTRITION.test(t);
  const health = HEALTH.test(t);
  if (PLAN.test(t) && (sport || /\d/.test(t) || previousIsDomain(previousUserMessage))) {
    return { topic: 'plan', cannedReply: null };
  }
  if (nutrition) return { topic: 'nutrition', cannedReply: null };
  if (health) return { topic: 'health', cannedReply: null };
  if (sport) return { topic: 'sport', cannedReply: null };
  if (SMALLTALK.test(t)) return { topic: 'smalltalk', cannedReply: null };

  // Relance courte d'une question du domaine (« et en mars ? », « combien de fois ? ») :
  // seulement si la phrase a la forme d'une relance, pas pour un nouveau sujet.
  if (t.length <= 80 && FOLLOW_UP.test(t) && previousIsDomain(previousUserMessage)) {
    return { topic: 'sport', cannedReply: null };
  }
  return { topic: 'off-topic', cannedReply: offTopicReply(username) };
}

function previousIsDomain(previous: string | undefined): boolean {
  if (!previous) return false;
  const p = normalize(previous);
  return SPORT.test(p) || NUTRITION.test(p) || HEALTH.test(p) || PLAN.test(p);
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

/** Le modèle refuse une question que le serveur a pourtant jugée dans le périmètre. */
const REFUSAL =
  /je ne peux t'aider que|je ne reponds qu|(?:en dehors|hors) de mon (?:domaine|perimetre)|je ne suis pas (?:en mesure|autorise) de repondre a cette question/;

export function looksLikeRefusal(reply: string): boolean {
  return REFUSAL.test(normalize(reply));
}
