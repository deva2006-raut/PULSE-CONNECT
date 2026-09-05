export type IndianLanguage = { code: string; name: string; native: string; sample: string }

export const indianLanguages: IndianLanguage[] = [
  { code: 'AUTO', name: 'Auto detect', native: 'Auto detect', sample: 'Language detected from your message' },
  { code: 'EN', name: 'English', native: 'English', sample: 'I need O+ blood' },
  { code: 'HI', name: 'Hindi', native: 'हिन्दी', sample: 'मुझे O+ रक्त चाहिए' },
  { code: 'MR', name: 'Marathi', native: 'मराठी', sample: 'मला O+ रक्त पाहिजे' },
  { code: 'BN', name: 'Bengali', native: 'বাংলা', sample: 'আমার O+ রক্ত দরকার' },
  { code: 'GU', name: 'Gujarati', native: 'ગુજરાતી', sample: 'મારે O+ રક્ત જોઈએ' },
  { code: 'PA', name: 'Punjabi', native: 'ਪੰਜਾਬੀ', sample: 'ਮੈਨੂੰ O+ ਖੂਨ ਚਾਹੀਦਾ ਹੈ' },
  { code: 'TA', name: 'Tamil', native: 'தமிழ்', sample: 'எனக்கு O+ இரத்தம் தேவை' },
  { code: 'TE', name: 'Telugu', native: 'తెలుగు', sample: 'నాకు O+ రక్తం కావాలి' },
  { code: 'KN', name: 'Kannada', native: 'ಕನ್ನಡ', sample: 'ನನಗೆ O+ ರಕ್ತ ಬೇಕು' },
  { code: 'ML', name: 'Malayalam', native: 'മലയാളം', sample: 'എനിക്ക് O+ രക്തം വേണം' },
  { code: 'OR', name: 'Odia', native: 'ଓଡ଼ିଆ', sample: 'ମୋତେ O+ ରକ୍ତ ଦରକାର' },
  { code: 'AS', name: 'Assamese', native: 'অসমীয়া', sample: 'মোক O+ তেজ লাগে' },
  { code: 'UR', name: 'Urdu', native: 'اردو', sample: 'مجھے O+ خون چاہیے' },
  { code: 'SA', name: 'Sanskrit', native: 'संस्कृतम्', sample: 'मह्यं O+ रक्तम् आवश्यकम्' },
  { code: 'KOK', name: 'Konkani', native: 'कोंकणी', sample: 'म्हाका O+ रक्त जाय' },
  { code: 'NE', name: 'Nepali', native: 'नेपाली', sample: 'मलाई O+ रगत चाहिन्छ' },
  { code: 'KS', name: 'Kashmiri', native: 'कॉशुर', sample: 'مےٚ O+ رَتھ چھُ ضرورت' },
  { code: 'SD', name: 'Sindhi', native: 'سنڌي', sample: 'مون کي O+ رت گهرجي' },
  { code: 'MAI', name: 'Maithili', native: 'मैथिली', sample: 'हमरा O+ रक्त चाही' },
  { code: 'DO', name: 'Dogri', native: 'डोगरी', sample: 'मीगी O+ खून चाहिदा' },
  { code: 'MNI', name: 'Manipuri', native: 'মৈতৈলোন্', sample: 'ঐগী O+ ইশিং যাই' },
  { code: 'BRX', name: 'Bodo', native: 'बरʼ', sample: 'आंनो O+ थांखि नांगौ' },
  { code: 'SAT', name: 'Santali', native: 'ᱥᱟᱱᱛᱟᱲᱤ', sample: 'ᱤᱧ O+ ᱢᱟᱨᱟᱝ ᱱᱟᱢ' },
]

const scriptRanges: Array<{ code: string; start: number; end: number }> = [
  { code: 'HI', start: 0x0900, end: 0x097f },
  { code: 'BN', start: 0x0980, end: 0x09ff },
  { code: 'GU', start: 0x0a80, end: 0x0aff },
  { code: 'PA', start: 0x0a00, end: 0x0a7f },
  { code: 'OR', start: 0x0b00, end: 0x0b7f },
  { code: 'TA', start: 0x0b80, end: 0x0bff },
  { code: 'TE', start: 0x0c00, end: 0x0c7f },
  { code: 'KN', start: 0x0c80, end: 0x0cff },
  { code: 'ML', start: 0x0d00, end: 0x0d7f },
  { code: 'UR', start: 0x0600, end: 0x06ff },
  { code: 'SAT', start: 0x1c50, end: 0x1c7f },
]

export function detectIndianLanguage(text: string) {
  for (const character of text) {
    const codePoint = character.codePointAt(0) ?? 0
    const match = scriptRanges.find(range => codePoint >= range.start && codePoint <= range.end)
    if (match) return match.code
  }
  return 'EN'
}

export const languageReply: Record<string, string> = {
  EN: 'Understood. I am coordinating the hospital and unit details while looking for the closest verified matches.',
  HI: 'समझ गया। मैं अस्पताल और यूनिट की जानकारी के साथ नज़दीकी सत्यापित मैच खोज रहा हूँ।',
  MR: 'समजले. मी रुग्णालय आणि युनिटची माहिती घेऊन जवळचे सत्यापित जुळणारे शोधत आहे.',
  BN: 'বুঝেছি। আমি হাসপাতাল ও ইউনিটের তথ্য নিয়ে কাছাকাছি যাচাইকৃত ম্যাচ খুঁজছি।',
  GU: 'સમજાયું. હું હોસ્પિટલ અને યુનિટની વિગતો સાથે નજીકના ચકાસાયેલા મેળ શોધી રહ્યો છું.',
  PA: 'ਸਮਝ ਗਿਆ। ਮੈਂ ਹਸਪਤਾਲ ਅਤੇ ਯੂਨਿਟ ਦੀ ਜਾਣਕਾਰੀ ਨਾਲ ਨੇੜਲੇ ਪ੍ਰਮਾਣਿਤ ਮੇਲ ਲੱਭ ਰਿਹਾ ਹਾਂ।',
  TA: 'புரிந்தது. மருத்துவமனை மற்றும் யூனிட் விவரங்களுடன் அருகிலுள்ள சரிபார்க்கப்பட்ட பொருத்தங்களைத் தேடுகிறேன்.',
  TE: 'అర్థమైంది. ఆసుపత్రి మరియు యూనిట్ వివరాలతో సమీపంలోని ధృవీకరించబడిన సరిపోలికలను వెతుకుతున్నాను.',
  KN: 'ಅರ್ಥವಾಯಿತು. ಆಸ್ಪತ್ರೆ ಮತ್ತು ಯೂನಿಟ್ ವಿವರಗಳೊಂದಿಗೆ ಹತ್ತಿರದ ಪರಿಶೀಲಿತ ಹೊಂದಾಣಿಕೆಗಳನ್ನು ಹುಡುಕುತ್ತಿದ್ದೇನೆ.',
  ML: 'മനസ്സിലായി. ആശുപത്രിയുടെയും യൂണിറ്റിന്റെയും വിവരങ്ങളോടെ അടുത്തുള്ള പരിശോധിച്ച പൊരുത്തങ്ങൾ കണ്ടെത്തുന്നു.',
  OR: 'ବୁଝିଲି। ହସ୍ପିଟାଲ ଏବଂ ୟୁନିଟ୍ ବିବରଣୀ ସହିତ ନିକଟସ୍ଥ ଯାଞ୍ଚିତ ମ୍ୟାଚ୍ ଖୋଜୁଛି।',
  AS: 'বুজিলোঁ। চিকিৎসালয় আৰু ইউনিটৰ তথ্যৰে ওচৰৰ যাচাইকৃত মিল বিচাৰি আছোঁ।',
  UR: 'سمجھ گیا۔ میں ہسپتال اور یونٹ کی معلومات کے ساتھ قریبی تصدیق شدہ میچ تلاش کر رہا ہوں۔',
}
