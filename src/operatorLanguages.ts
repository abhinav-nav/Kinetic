// Example operator corrections for the ordered transfer in UR5 episode 20.
// Sarvam's language identifier for Odia is od-IN.
export const languages: {code:string,name:string,native:string,example:string}[] = [
 {code:'en-IN',name:'English',native:'English',example:'Place the red cylinder and then the blue cube in the storage box.'},
 {code:'hi-IN',name:'Hindi',native:'हिन्दी',example:'पहले लाल सिलेंडर और फिर नीला क्यूब स्टोरेज बॉक्स में रखें।'},
 {code:'bn-IN',name:'Bengali',native:'বাংলা',example:'প্রথমে লাল সিলিন্ডারটি এবং তারপর নীল কিউবটি স্টোরেজ বক্সে রাখুন।'},
 {code:'gu-IN',name:'Gujarati',native:'ગુજરાતી',example:'પહેલાં લાલ સિલિન્ડર અને પછી વાદળી ક્યુબ સ્ટોરેજ બૉક્સમાં મૂકો.'},
 {code:'kn-IN',name:'Kannada',native:'ಕನ್ನಡ',example:'ಮೊದಲು ಕೆಂಪು ಸಿಲಿಂಡರ್ ಮತ್ತು ನಂತರ ನೀಲಿ ಕ್ಯೂಬ್ ಅನ್ನು ಸ್ಟೋರೇಜ್ ಬಾಕ್ಸ್‌ನಲ್ಲಿ ಇರಿಸಿ.'},
 {code:'ml-IN',name:'Malayalam',native:'മലയാളം',example:'ആദ്യം ചുവന്ന സിലിണ്ടറും പിന്നീട് നീല ക്യൂബും സ്റ്റോറേജ് ബോക്സിൽ വയ്ക്കുക.'},
 {code:'mr-IN',name:'Marathi',native:'मराठी',example:'प्रथम लाल सिलेंडर आणि नंतर निळा क्यूब स्टोरेज बॉक्समध्ये टाका.'},
 {code:'od-IN',name:'Odia',native:'ଓଡ଼ିଆ',example:'ପ୍ରଥମେ ଲାଲ ସିଲିଣ୍ଡର ଏବଂ ତା’ପରେ ନୀଳ କ୍ୟୁବକୁ ଷ୍ଟୋରେଜ୍ ବକ୍ସରେ ରଖନ୍ତୁ।'},
 {code:'pa-IN',name:'Punjabi',native:'ਪੰਜਾਬੀ',example:'ਪਹਿਲਾਂ ਲਾਲ ਸਿਲੰਡਰ ਅਤੇ ਫਿਰ ਨੀਲਾ ਕਿਊਬ ਸਟੋਰੇਜ ਬਾਕਸ ਵਿੱਚ ਰੱਖੋ।'},
 {code:'ta-IN',name:'Tamil',native:'தமிழ்',example:'முதலில் சிவப்பு சிலிண்டரையும் பின்னர் நீல கியூபையும் ஸ்டோரேஜ் பாக்ஸில் வைக்கவும்.'},
 {code:'te-IN',name:'Telugu',native:'తెలుగు',example:'ముందుగా ఎరుపు సిలిండర్‌ను, ఆ తర్వాత నీలం క్యూబ్‌ను స్టోరేజ్ బాక్స్‌లో ఉంచండి.'}
]

// Only the translated sentences from verified Mayura v1 responses are bundled.
// See docs/operator-language.md for the verification method and limitations.
const translated = new Map([
 ['en-IN',languages[0].example],
 ['hi-IN','First, put the red cylinder and then the blue cube in the storage box.'],
 ['bn-IN','First, put the red cylinder and then the blue cube in the storage box.'],
 ['gu-IN','First, put the red cylinder and then the blue cube into the storage box.'],
 ['kn-IN','First, place the red cylinder and then the blue cube in the storage box.'],
 ['ml-IN','First, place the red cylinder and then the blue cube into the storage box.'],
 ['mr-IN','First, put the red cylinder and then the blue cube in the storage box.'],
 ['od-IN','First, put the red cylinder and then the blue cube into the storage box.'],
 ['pa-IN','First, put the red cylinder and then the blue cube in the storage box.'],
 ['ta-IN','First, place the red cylinder and then the blue cube into the storage box.'],
 ['te-IN','First, place the red cylinder, and then the blue cube into the storage box.']
])
for (const item of languages) Object.freeze(item)
Object.freeze(languages)

/** Compare code and text literally. Even edits to punctuation require a fresh translation. */
export function exampleTranslation(code:string,text:string):string|null {
 return languages.some(l => l.code === code && l.example === text) ? translated.get(code) ?? null : null
}
