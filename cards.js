// Prompt decks for the voice rooms: Truth or Dare, and language exchange topics.
// Each card carries the same prompt in Arabic (Darija-friendly) and English.

const TRUTHS = [
  ['آخر كذبة قلتيها على شي حد؟', 'What was the last lie you told someone?'],
  ['شكون أول شخص كتفكر فيه ملي كتفيق؟', 'Who is the first person you think about when you wake up?'],
  ['شي حاجة كتخبيها على واليديك؟', 'What is something you hide from your parents?'],
  ['أكثر حاجة كتندم عليها هاد العام؟', 'What do you regret most this year?'],
  ['واش عندك شي حبيب سابق و باقي كتفكر فيه؟', 'Do you still think about an ex?'],
  ['شحال من مرة كذبتي فهاد الغرفة؟', 'How many times have you lied in this room tonight?'],
  ['أكثر عادة خايبة عندك؟', 'What is your worst habit?'],
  ['شي حاجة ما عمرك قلتيها لحد هنا؟', 'What is something you have never told anyone here?'],
  ['آخر مرة بكيتي كانت على شنو؟', 'What was the last thing that made you cry?'],
  ['واش كتقلب على الحب ولا على الصحاب؟', 'Are you looking for love or for friends?'],
  ['شكون فهاد الغرفة كتحسو الأقرب ليك؟', 'Who in this room feels closest to you?'],
  ['أكبر مبلغ صرفتيه على شي حاجة تافهة؟', 'What is the most you have spent on something silly?'],
  ['شي سر صغير على خدمتك ولا دراستك؟', 'Tell a small secret about your work or study.'],
  ['واش سبق ليك تخوني شي حد؟', 'Have you ever betrayed someone?'],
  ['آخر مرة حسيتي بالغيرة كانت على شكون؟', 'Who made you jealous last?']
];

const DARES = [
  ['غني شي جملة من أغنية كتعجبك بصوت عالي.', 'Sing one line of a song you like, out loud.'],
  ['قول ثلاث كلمات بالدارجة بالعكس.', 'Say three words backwards, out loud.'],
  ['قلد صوت شي حيوان لمدة 10 ثواني.', 'Imitate an animal for ten seconds.'],
  ['عيط لشي حد فالغرفة بسمية دلع.', 'Call someone in the room by a nickname for the rest of the round.'],
  ['قول أطرف حاجة وقعت ليك هاد السيمانة.', 'Tell the funniest thing that happened to you this week.'],
  ['تكلم بالعربية الفصحى لمدة دقيقة.', 'Speak in formal Arabic for one minute.'],
  ['قول للي على يمينك حاجة كتعجبك فيه.', 'Compliment the person on your right.'],
  ['غني "هابي بيرثداي" بصوت حزين.', 'Sing "Happy Birthday" in a sad voice.'],
  ['قوله رقم من 1 لـ10، وهو كيختار ليك تحدي.', 'Say a number from 1 to 10 and let the host pick your dare.'],
  ['حاول تقول جملة كاملة بلا حرف الألف.', 'Say a full sentence without the letter A.'],
  ['قول اسم أول واحد حبك فحياتك (ولا قول "سر").', 'Name your first crush, or say "secret".'],
  ['دير صوت ضحك شرير لمدة 5 ثواني.', 'Do an evil laugh for five seconds.'],
  ['وصف الغرفة بثلاث كلمات فقط.', 'Describe this room in exactly three words.']
];

const TOPICS = [
  ['شنو كتفطر عادة؟ وشنو كتفطر فالعطلة؟', 'What do you usually have for breakfast, and what do you have on holiday?'],
  ['وصف ليا المدينة ديالك فثلاث جمل.', 'Describe your city in three sentences.'],
  ['شنو أكثر كلمة كتستعملها فنهارك؟', 'What is the word you use most in a day?'],
  ['حاجة صغيرة كتفرحك دايما؟', 'What small thing always makes you happy?'],
  ['شنو كتعاون بيه الناس فالعائلة؟', 'How do you help out in your family?'],
  ['أحسن ماكلة مغربية عندك؟ وشنو أحسن ماكلة أجنبية جربتي؟', 'Best Moroccan food you have had, and the best foreign food you have tried?'],
  ['كيفاش كتقول "ما فهمتش" بطريقة مؤدبة؟', 'How do you say "I did not understand" politely?'],
  ['شنو الفرق بين "بغيت" و "بغيتي"؟ شرحها بالدارجة.', 'Explain the difference between "bghit" and "bghiti".'],
  ['شي مثل شعبي كتستعملو بزاف؟', 'What is a proverb you use a lot?'],
  ['كيفاش كتعرض على شي حد يخرج معاك؟', 'How do you invite someone to go out with you?'],
  ['شنو كتقول ملي كتسول على الثمن فالسوق؟', 'What do you say when you ask for a price in the market?'],
  ['وصف يومك بالعربية، جملة وحدة.', 'Describe your day in one Arabic sentence.'],
  ['شنو الفرق بين "هنا" و "هناك" فالمحادثة؟', 'Explain the difference between "hna" and "hnak" in conversation.'],
  ['شي حاجة كتعرف ديرها مزيان وتقدر تعلمها لصاحبك؟', 'Something you do well that you could teach a friend?'],
  ['كيفاش كتقول لشي حد "الله يعطيك الصحة" بالإنجليزية؟', 'How do you say "may God give you health" in English?']
];

function pick(deck, seed) {
  const i = Math.floor((seed === undefined ? Math.random() : seed) * deck.length) % deck.length;
  return deck[i];
}

// Returns { kind: 'truth'|'dare', ar, en } for a Truth or Dare room.
function drawTruthOrDare(forceKind) {
  const kind = forceKind || (Math.random() < 0.5 ? 'truth' : 'dare');
  const [ar, en] = pick(kind === 'truth' ? TRUTHS : DARES);
  return { kind, ar, en };
}

// Returns { kind: 'topic', ar, en } for a language exchange room.
function drawTopic() {
  const [ar, en] = pick(TOPICS);
  return { kind: 'topic', ar, en };
}

module.exports = { drawTruthOrDare, drawTopic, TRUTHS, DARES, TOPICS };
