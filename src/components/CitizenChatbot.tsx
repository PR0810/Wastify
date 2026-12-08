import { useState, useRef, useEffect } from 'react';
import {
  Bot,
  X,
  Send,
  Sparkles,
  Trash2,
  Truck,
  Coins,
  Utensils,
  BookOpen,
  RotateCcw,
  User,
} from 'lucide-react';
import type { WasteReport, VehicleLocation, Profile } from '@/lib/supabase';
import { formatTimeAgo } from '@/lib/constants';
import { useLanguage } from '@/context/LanguageContext';

export type ChatbotAction =
  | 'open-report'
  | 'open-recyclable'
  | 'open-food'
  | 'open-tracking'
  | 'open-learning';

interface ChatMessage {
  id: string;
  sender: 'bot' | 'user';
  text: string;
  timestamp: Date;
  actions?: { label: string; action: ChatbotAction }[];
  suggestions?: string[];
}

interface CitizenChatbotProps {
  citizenName: string;
  vehicles: (VehicleLocation & { driver?: Profile })[];
  userLocation: { lat: number; lng: number } | null;
  reports: WasteReport[];
  totalPoints: number;
  onAction: (action: ChatbotAction) => void;
}

type LangMode = 'hi' | 'en' | 'hinglish';

const QUICK_SUGGESTIONS = [
  'Kachre wali gaadi kab aayegi?',
  'Plastic jalane ke nuksan kya hain?',
  'Waste segregation kaise karein?',
  'Complaint kaise karein?',
  'Mera status aur points dikhao',
];

function detectLanguage(text: string): LangMode {
  if (/[\u0900-\u097F]/.test(text)) return 'hi';
  if (
    /\b(kya|kaise|kab|kahan|kaha|aayegi|ayegi|aayega|gaadi|gadi|kachra|kachre|geela|gila|sookha|sukha|nuksan|jalane|jalana|mera|meri|mere|batao|btaiye|chalate|karna|karein|chahiye|hai|hain|aur|nahi)\b/i.test(
      text
    )
  ) {
    return 'hinglish';
  }
  return 'en';
}

function calculateDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function generateBotResponse(
  query: string,
  ctx: {
    citizenName: string;
    vehicles: (VehicleLocation & { driver?: Profile })[];
    userLocation: { lat: number; lng: number } | null;
    reports: WasteReport[];
    totalPoints: number;
  }
): Omit<ChatMessage, 'id' | 'sender' | 'timestamp'> {
  const q = query.toLowerCase().trim();
  const lang = detectLanguage(query);

  const pendingCount = ctx.reports.filter((r) => r.status === 'pending').length;
  const inProgressCount = ctx.reports.filter((r) => r.status === 'in_progress').length;
  const resolvedCount = ctx.reports.filter((r) => r.status === 'resolved').length;

  // 1. Greeting
  if (/^(hi|hii|hello|hey|namaste|namaskar|hlo|hola|नमस्ते|हेलो)\b/.test(q)) {
    if (lang === 'hi') {
      return {
        text: `नमस्ते ${ctx.citizenName}! 👋 मैं **Wastify AI सहायक** हूँ।\n\nआप मुझसे पूछ सकते हैं:\n• **कचरा प्रबंधन (Waste Management):** कचरा अलग करना, रीसाइक्लिंग, कम्पोस्टिंग, ई-वेस्ट, सैनिटरी वेस्ट और प्लास्टिक जलाने के नुकसान\n• **लाइव ट्रक और ड्राइवर स्टेटस** (वास्तविक डेटा)\n• **शिकायत (Report Waste), कचरा बेचें (Sell Waste), या खाना दान करें (Donate Food)**\n• **आपकी शिकायतें और रिवॉर्ड पॉइंट्स**`,
        suggestions: [
          'कचरे वाली गाड़ी कब आएगी?',
          'प्लास्टिक जलाने के नुकसान बताओ',
          'मेरा स्टेटस और पॉइंट्स दिखाओ',
        ],
      };
    }
    if (lang === 'en') {
      return {
        text: `Hello ${ctx.citizenName}! 👋 I am **Wastify AI Sahayak**.\n\nYou can ask me about:\n• **Waste Management:** Segregation, Recycling, Composting, E-Waste, Sanitary Waste, and harms of burning plastic\n• **Live Truck & Driver Status** (real-time data)\n• **How to use Wastify:** Report Waste, Sell Waste, Donate Food, Learning Hub\n• **Your live complaints & reward points**`,
        suggestions: [
          'Where is the garbage truck?',
          'Why is burning plastic harmful?',
          'Show my status and points',
        ],
      };
    }
    return {
      text: `Namaste ${ctx.citizenName}! 👋 Main **Wastify AI Sahayak** hoon.\n\nAap mujhse pooch sakte hain:\n• **Waste Management:** Waste Segregation, Recycling, Composting, E-Waste, Sanitary Waste aur Plastic jalane ke nuksan\n• **Live Truck & Driver Status** (real-time Supabase data)\n• **Website Guide:** Complaint kaise karein, Waste Sell, Food Donate, Learning Hub\n• **Aapke real Pending/Resolved complaints aur Reward Points**`,
      suggestions: QUICK_SUGGESTIONS.slice(0, 4),
    };
  }

  // 2. Plastic burning harms (strictly covering harmful smoke, air pollution & health risks)
  if (
    /(plastic.*(burn|jala|jalana|jalane|smoke|dhua|dhuan|aag)|burn.*plastic|प्लास्टिक.*जला|जलाने.*नुकसान)/.test(
      q
    )
  ) {
    if (lang === 'hi') {
      return {
        text: `**प्लास्टिक जलाना बहुत खतरनाक है!** 🔥⚠️\n\n1. **जहरीला धुआँ (Harmful Smoke):** प्लास्टिक जलाने से डाइऑक्सिन (Dioxins), फ्यूरान (Furans), कार्बन मोनोऑक्साइड और माइक्रोप्लास्टिक्स जैसी जहरीली गैसें निकलती हैं।\n2. **वायु प्रदूषण (Air Pollution):** यह धुआँ हवा की गुणवत्ता (AQI) को तेजी से खराब करता है और वातावरण में लंबे समय तक बना रहता है।\n3. **स्वास्थ्य जोखिम (Health Risks):**\n   • अस्थमा, ब्रोंकाइटिस और सांस लेने में तकलीफ\n   • आँखों और गले में जलन व खांसी\n   • फेफड़ों, हृदय और रोग-प्रतिरोधक क्षमता को गंभीर नुकसान, और लंबे समय में कैंसर का खतरा।\n\n✅ **सही तरीका:** प्लास्टिक (जैसे बोतलें, रैपर, पैकेट) को कभी न जलाएं — इसे सूखे कचरे में अलग रखें और Wastify पर **Sell Waste** या रीसाइक्लिंग के लिए दें।`,
        actions: [{ label: 'Sell Waste पर रीसाइकल करें', action: 'open-recyclable' }],
        suggestions: ['कचरा अलग कैसे करें?', 'रीसाइक्लिंग क्या है?'],
      };
    }
    if (lang === 'en') {
      return {
        text: `**Burning plastic is extremely dangerous!** 🔥⚠️\n\n1. **Harmful Smoke:** Burning plastic releases toxic chemicals such as **dioxins, furans, carbon monoxide, and microplastics**.\n2. **Air Pollution:** It heavily degrades local air quality (PM2.5 & toxic smog) and contaminates surrounding soil and water.\n3. **Health Risks:**\n   • Triggers asthma, bronchitis, and breathing difficulties\n   • Causes eye, nose, and throat irritation\n   • Increases long-term risk of lung damage, heart disease, and cancer.\n\n✅ **What to do instead:** Never burn plastic items (bottles, bags, wrappers). Keep them in dry recyclable waste and hand them over via **Sell Waste** on Wastify.`,
        actions: [{ label: 'Recycle via Sell Waste', action: 'open-recyclable' }],
        suggestions: ['How to segregate waste?', 'What is recycling?'],
      };
    }
    return {
      text: `**Plastic jalana bahut khatarnak hai!** 🔥⚠️\n\n1. **Harmful Smoke (Zahreela Dhuaan):** Plastic jalane se **dioxins, furans, carbon monoxide aur microplastics** jaisi zahreeli gasein nikalti hain.\n2. **Air Pollution:** Yeh dhuaan hawa ko behad pradushit karta hai (PM2.5 aur toxic smog badhata hai) aur aas-paas ki hawa ko saans lene layak nahi chhodta.\n3. **Health Risks (Sehat par Asar):**\n   • Asthma, bronchitis aur saans lene mein takleef\n   • Aankhon aur gale mein jalan, lagatar khansi\n   • Lambe samay mein fefdon (lungs), dil ki bimari aur cancer ka khatra.\n\n✅ **Sahi Upay:** Plastic bottles, wrappers ya polythene ko kabhi na jalayein — inhe sookhe kachre mein alag rakhkar Wastify par **Sell Waste** ya recycling ke liye dein.`,
      actions: [{ label: 'Sell Waste par Recycle Karein', action: 'open-recyclable' }],
      suggestions: ['Waste segregation kaise karein?', 'Recycling kya hoti hai?'],
    };
  }

  // 3. Garbage truck / driver arrival / live tracking (NO GUESSED ETA, REAL DATA ONLY)
  if (
    /(gaadi|gadi|truck|van|driver|kachra wala|kachre wala|kachre wali|kab aayegi|kab ayegi|kab aayega|track|tracking|location|kahan hai|kaha hai|eta|pickup time|गाड़ी|ट्रक|ड्राइवर)/.test(
      q
    )
  ) {
    if (ctx.vehicles.length === 0) {
      if (lang === 'hi') {
        return {
          text: `अभी कोई भी कचरा संग्रहण वाहन (Truck) लाइव GPS लोकेशन साझा नहीं कर रहा है (Active Trucks: **0**)।\n\nइसलिए इस समय **वास्तविक ट्रक लोकेशन और पहुंचने का समय (ETA) उपलब्ध नहीं है।** जैसे ही कोई ड्राइवर अपनी ड्यूटी शुरू करके GPS ऑन करेगा, वह **"Track Driver"** टैब में लाइव दिखने लगेगा।`,
          actions: [{ label: 'Track Driver मैप देखें', action: 'open-tracking' }],
          suggestions: ['मेरा स्टेटस दिखाओ', 'शिकायत कैसे करें?'],
        };
      }
      if (lang === 'en') {
        return {
          text: `No garbage collection trucks are currently broadcasting live GPS (Active Trucks: **0**).\n\nTherefore, **real-time truck location and ETA are not available right now.** As soon as a driver starts their round and turns on GPS, they will appear live in the **Track Driver** tab.`,
          actions: [{ label: 'Open Track Driver Map', action: 'open-tracking' }],
          suggestions: ['Show my status and points', 'How to file a complaint?'],
        };
      }
      return {
        text: `Abhi koi bhi garbage collection truck live GPS broadcast nahi kar raha hai (Active Trucks: **0**).\n\nIsliye abhi **real-time truck location aur ETA (aane ka samay) uplabdh nahi hai.** Jaise hi koi driver round shuru karke GPS on karega, woh **"Track Driver"** tab mein live dikh jayega.`,
        actions: [{ label: 'Track Driver Map Dekhein', action: 'open-tracking' }],
        suggestions: ['Mera status aur points dikhao', 'Complaint kaise karein?'],
      };
    }

    const driverList = ctx.vehicles
      .slice(0, 3)
      .map((v) => {
        const name = v.driver?.full_name || 'Collection Driver';
        const updated = formatTimeAgo(v.updated_at);
        const speedInfo = v.speed > 0 ? ` • Speed: ${Math.round(v.speed)} km/h` : '';
        return `• **${name}** (Updated ${updated}${speedInfo})`;
      })
      .join('\n');

    let locationLine = '';
    if (ctx.userLocation) {
      const sorted = [...ctx.vehicles]
        .map((v) => ({
          v,
          distKm: calculateDistanceKm(
            ctx.userLocation!.lat,
            ctx.userLocation!.lng,
            v.latitude,
            v.longitude
          ),
        }))
        .sort((a, b) => a.distKm - b.distKm);

      const nearest = sorted[0];
      const nearestDriver = nearest.v.driver?.full_name || 'Collection Driver';
      locationLine =
        lang === 'hi'
          ? `\n\n📍 **सबसे नज़दीकी ट्रक:** ${nearestDriver} (सीधी GPS दूरी: **${nearest.distKm.toFixed(2)} km**)\nℹ️ *नोट: सटीक पहुंचने का समय (ETA) अभी उपलब्ध नहीं है, कृपया लाइव पिन के लिए मैप देखें।*`
          : lang === 'en'
          ? `\n\n📍 **Nearest Truck:** ${nearestDriver} (straight-line GPS distance: **${nearest.distKm.toFixed(2)} km**)\nℹ️ *Note: Exact arrival time (ETA) is not available in the system; please check the live map for movement.*`
          : `\n\n📍 **Sabse Nazdeeki Truck:** ${nearestDriver} (seedhi GPS doori: **${nearest.distKm.toFixed(2)} km**)\nℹ️ *Note: Exact aane ka samay (ETA) abhi uplabdh nahi hai; live movement ke liye map dekhein.*`;
    } else {
      locationLine =
        lang === 'hi'
          ? `\n\nℹ️ आपकी डिवाइस की GPS लोकेशन अभी उपलब्ध नहीं है, इसलिए दूरी और ETA नहीं दिखाया जा सकता।`
          : lang === 'en'
          ? `\n\nℹ️ Your device GPS location is currently unavailable, so distance and ETA cannot be calculated.`
          : `\n\nℹ️ Aapke device ki GPS location abhi uplabdh nahi hai, isliye doori aur ETA calculate nahi ho sakta.`;
    }

    const headerText =
      lang === 'hi'
        ? `अभी **${ctx.vehicles.length}** कचरा संग्रहण वाहन लाइव हैं:\n${driverList}${locationLine}`
        : lang === 'en'
        ? `There are currently **${ctx.vehicles.length}** active collection truck(s) broadcasting live GPS:\n${driverList}${locationLine}`
        : `Abhi **${ctx.vehicles.length}** active garbage collection truck(s) live GPS par hain:\n${driverList}${locationLine}`;

    return {
      text: headerText,
      actions: [{ label: lang === 'en' ? 'Open Live Truck Map' : 'Live Truck Map Kholo', action: 'open-tracking' }],
      suggestions: [
        lang === 'en' ? 'Show my status and points' : 'Mera status aur points dikhao',
        lang === 'en' ? 'How to file a complaint?' : 'Complaint kaise karein?',
      ],
    };
  }

  // 4. Live Citizen Status / Points / Complaints (100% Real Supabase Data)
  if (
    /(status|points|reward|pending|resolved|meri report|mera report|mere points|kitne|kitna|स्टेटस|पॉइंट्स|शिकायतें)/.test(
      q
    ) &&
    !/(kaise kare|how to|file|karna)/.test(q)
  ) {
    if (lang === 'hi') {
      return {
        text: `📊 **आपका वास्तविक Wastify डैशबोर्ड डेटा:**\n\n• **Pending शिकायतें:** ${pendingCount}\n• **In-Progress शिकायतें:** ${inProgressCount}\n• **Resolved शिकायतें:** ${resolvedCount}\n• **कुल Reward Points:** ${ctx.totalPoints}\n• **Active Live Trucks:** ${ctx.vehicles.length}`,
        actions: [
          { label: 'नई शिकायत दर्ज करें', action: 'open-report' },
          { label: 'Live Truck Map देखें', action: 'open-tracking' },
        ],
        suggestions: ['कचरे वाली गाड़ी कब आएगी?', 'रिवॉर्ड पॉइंट्स कैसे बढ़ाएं?'],
      };
    }
    if (lang === 'en') {
      return {
        text: `📊 **Your Real-Time Wastify Dashboard Data:**\n\n• **Pending Complaints:** ${pendingCount}\n• **In-Progress Complaints:** ${inProgressCount}\n• **Resolved Complaints:** ${resolvedCount}\n• **Total Reward Points:** ${ctx.totalPoints}\n• **Active Live Trucks:** ${ctx.vehicles.length}`,
        actions: [
          { label: 'Report Waste', action: 'open-report' },
          { label: 'Track Live Trucks', action: 'open-tracking' },
        ],
        suggestions: ['Where is the garbage truck?', 'How to earn more points?'],
      };
    }
    return {
      text: `📊 **Aapka Real-Time Wastify Dashboard Data:**\n\n• **Pending Complaints:** ${pendingCount}\n• **In-Progress Complaints:** ${inProgressCount}\n• **Resolved Complaints:** ${resolvedCount}\n• **Total Reward Points:** ${ctx.totalPoints}\n• **Active Live Trucks:** ${ctx.vehicles.length}`,
      actions: [
        { label: 'Report Waste Karein', action: 'open-report' },
        { label: 'Live Truck Map Dekhein', action: 'open-tracking' },
      ],
      suggestions: ['Kachre wali gaadi kab aayegi?', 'Waste sell kaise karein?'],
    };
  }

  // 5. How to file a complaint / report waste
  if (
    /(complaint|complain|shikayat|report|dakhal|kachra report|waste report|otp|kooda|kuda|gandagi|शिकायत)/.test(
      q
    ) &&
    !/(sell|bech|food|khana|donate)/.test(q)
  ) {
    if (lang === 'hi') {
      return {
        text: `**Wastify पर शिकायत (Report Waste) करने का तरीका:**\n\n1. **"Report Waste"** बटन पर क्लिक करें।\n2. कचरे का प्रकार चुनें (जैसे *Road Waste*, *Overflowing Bin*, *Illegal Dumping*)।\n3. आपकी **GPS लोकेशन** अपने आप जुड़ जाएगी।\n4. विवरण या फोटो जोड़कर **Submit** करें।\n5. सबमिट करने पर आपको **4-अंकों का Verification OTP** मिलेगा — ड्राइवर द्वारा कचरा उठाने के बाद ही यह OTP साझा करें।\n\n📊 आपकी अभी **${pendingCount} Pending**, **${inProgressCount} In-Progress**, और **${resolvedCount} Resolved** शिकायतें हैं।`,
        actions: [{ label: 'अभी Report Waste करें', action: 'open-report' }],
        suggestions: ['कचरे वाली गाड़ी कब आएगी?', 'कचरा अलग कैसे करें?'],
      };
    }
    if (lang === 'en') {
      return {
        text: `**How to File a Waste Complaint on Wastify:**\n\n1. Click the **"Report Waste"** button.\n2. Choose the waste category (*Road Waste*, *Overflowing Bin*, *Illegal Dumping*, etc.).\n3. Your **GPS location** is tagged automatically.\n4. Add a short description or photo URL and click **Submit**.\n5. You will receive a **4-digit Verification OTP** — share it with the driver only after pickup.\n\n📊 Your live status: **${pendingCount} Pending**, **${inProgressCount} In-Progress**, **${resolvedCount} Resolved**.`,
        actions: [{ label: 'Report Waste Now', action: 'open-report' }],
        suggestions: ['Where is the garbage truck?', 'How to segregate waste?'],
      };
    }
    return {
      text: `**Wastify par Complaint (Report Waste) karne ka tarika:**\n\n1. Dashboard par **"Report Waste"** button par click karein.\n2. Waste type chunein (*Road Waste*, *Overflowing Bin*, *Illegal Dumping*, etc.).\n3. Aapki **GPS location** automatic tag ho jayegi.\n4. Short description ya photo URL add karke **Submit** karein.\n5. Submit karte hi aapko ek **4-digit Verification OTP** milega — jab driver kachra collect kar le, tabhi unhe yeh OTP dein.\n\n📊 Aapka live status: **${pendingCount} Pending**, **${inProgressCount} In-Progress**, **${resolvedCount} Resolved**.`,
      actions: [{ label: 'Abhi Report Waste Karein', action: 'open-report' }],
      suggestions: ['Kachre wali gaadi kab aayegi?', 'Waste sell kaise karein?'],
    };
  }

  // 6. Composting
  if (/(compost|composting|khad|खाद|organic waste|kitchen waste)/.test(q)) {
    if (lang === 'hi') {
      return {
        text: `**कम्पोस्टिंग (Composting) क्या है?** 🌱\n\nगीले और जैविक कचरे (जैसे सब्जियों-फलों के छिलके, बचा खाना, चाय की पत्ती, सूखे पत्ते) को सड़ाकर प्राकृतिक खाद (**Compost**) बनाने की प्रक्रिया को कम्पोस्टिंग कहते हैं।\n\n**फायदे:**\n• घर के गमलों और बगीचे के लिए मुफ्त जैविक खाद मिलती है।\n• लैंडफिल में जाने वाला कचरा और बदबू/मीथेन गैस कम होती है।\n\n⚠️ *ध्यान रखें:* कम्पोस्ट बिन में प्लास्टिक, कांच, धातु या सैनिटरी कचरा न डालें।`,
        actions: [{ label: 'Eco Learning Hub देखें', action: 'open-learning' }],
        suggestions: ['कचरा अलग कैसे करें?', 'प्लास्टिक जलाने के नुकसान बताओ'],
      };
    }
    if (lang === 'en') {
      return {
        text: `**What is Composting?** 🌱\n\nComposting is the natural process of turning **wet organic waste** (e.g., vegetable & fruit peels, leftover food, coffee grounds, tea leaves, dry garden leaves) into nutrient-rich organic manure for plants.\n\n**Benefits:**\n• Reduces household waste sent to landfills by up to 50%.\n• Prevents harmful methane gas emissions from rotting mixed garbage.\n• Gives free natural fertilizer for home gardens.\n\n⚠️ *Tip:* Never put plastic, glass, metal, or sanitary waste into a compost bin.`,
        actions: [{ label: 'Open Learning Hub', action: 'open-learning' }],
        suggestions: ['How to segregate waste?', 'What is recycling?'],
      };
    }
    return {
      text: `**Composting kya hota hai?** 🌱\n\nGeela aur organic kachra (jaise sabzi-phal ke chhilke, bacha khana, chai patti, sookhe patte) ko natural tarike se **organic khad (compost)** mein badalne ko Composting kehte hain.\n\n**Fayde:**\n• Ghar ke paudhon ke liye free natural khad milti hai.\n• Landfill mein kachra aur badboo/methane gas kam hoti hai.\n\n⚠️ *Dhyan rakhein:* Compost mein plastic, glass, metal ya sanitary waste kabhi na dalein.`,
      actions: [{ label: 'Eco Learning Hub Dekhein', action: 'open-learning' }],
      suggestions: ['Waste segregation kaise karein?', 'Recycling kya hoti hai?'],
    };
  }

  // 7. E-Waste
  if (/(e-waste|ewaste|electronic|battery|batteries|charger|mobile|phone|laptop|cfl|ई-वेस्ट|बैटरी)/.test(q)) {
    if (lang === 'hi') {
      return {
        text: `**ई-वेस्ट (E-Waste) क्या है और इसे कैसे निपटाएं?** 🔋📱\n\n**उदाहरण:** खराब मोबाइल फोन, चार्जर, लैपटॉप, पुरानी बैटरियाँ, केबल, टूटे बल्ब/CFL।\n\n**क्यों खतरनाक है?** इनमें सीसा (Lead), पारा (Mercury) और कैडमियम जैसे जहरीले तत्व होते हैं जो मिट्टी और पानी को जहरीला बना सकते हैं।\n\n✅ **सही तरीका:** इसे कभी सामान्य डस्टबिन में न फेंकें और न ही जलाएं। इसे अधिकृत ई-वेस्ट रीसाइक्लर को दें या Wastify पर **Sell Waste** में E-Waste के रूप में लिस्ट करें।`,
        actions: [{ label: 'Sell Waste में E-Waste लिस्ट करें', action: 'open-recyclable' }],
        suggestions: ['सैनिटरी वेस्ट कैसे निपटाएं?', 'कचरा अलग कैसे करें?'],
      };
    }
    if (lang === 'en') {
      return {
        text: `**What is E-Waste and How to Dispose of It?** 🔋📱\n\n**Examples:** Old mobile phones, chargers, batteries, laptops, cables, broken LEDs/CFL bulbs.\n\n**Why be careful?** Electronics contain toxic heavy metals like **lead, mercury, and cadmium** that pollute soil and groundwater if dumped in regular trash.\n\n✅ **Safe Disposal:** Never throw e-waste in regular bins or burn it. Hand it over to authorized e-waste recyclers or list it under E-Waste in Wastify's **Sell Waste** section.`,
        actions: [{ label: 'List E-Waste in Sell Waste', action: 'open-recyclable' }],
        suggestions: ['How to dispose sanitary waste?', 'Why is burning plastic harmful?'],
      };
    }
    return {
      text: `**E-Waste kya hota hai aur ise kaise dispose karein?** 🔋📱\n\n**Examples:** Purane mobile phones, chargers, batteries, laptops, cables, kharab CFL/LED bulbs.\n\n**Khatra:** Inmein **lead, mercury aur cadmium** jaise toxic heavy metals hote hain jo mitti aur paani ko zehreela bana sakte hain.\n\n✅ **Sahi Tarika:** E-waste ko kabhi normal dustbin mein na phenkein aur na hi jalayein. Ise authorized e-waste recycler ko dein ya Wastify par **Sell Waste** mein list karein.`,
      actions: [{ label: 'Sell Waste mein E-Waste List Karein', action: 'open-recyclable' }],
      suggestions: ['Sanitary waste kaise dispose karein?', 'Plastic jalane ke nuksan kya hain?'],
    };
  }

  // 8. Sanitary Waste
  if (/(sanitary|diaper|pad|pads|napkin|bandage|cotton|mask|biomedical|सैनिटरी|डायपर|पैड)/.test(q)) {
    if (lang === 'hi') {
      return {
        text: `**सैनिटरी वेस्ट (Sanitary Waste) का सुरक्षित निपटान:** 🩹🚮\n\n**उदाहरण:** इस्तेमाल किए गए सैनिटरी पैड, बच्चों/बड़ों के डायपर, पट्टी (bandages), रूई, और इस्तेमाल किए गए मास्क।\n\n**सही तरीका:**\n1. इसे अखबार या कागज़ के लिफाफे में अच्छी तरह लपेटें।\n2. पैकेट पर स्पष्ट निशान/लेबल लगाएं।\n3. इसे गीले या रीसाइकल होने वाले सूखे कचरे में कभी न मिलाएं — अपने **स्थानीय नगर निगम (Local Municipal Guidelines)** के निर्धारित सैनिटरी/बायोमेडिकल बिन या कलेक्शन नियम के अनुसार ही अलग दें।`,
        actions: [{ label: 'Eco Learning Hub देखें', action: 'open-learning' }],
        suggestions: ['कचरा अलग कैसे करें?', 'ई-वेस्ट क्या है?'],
      };
    }
    if (lang === 'en') {
      return {
        text: `**How to Safely Dispose of Sanitary Waste:** 🩹🚮\n\n**Examples:** Used sanitary pads, diapers, bandages, soiled cotton, and used face masks.\n\n**Safe Method:**\n1. Wrap each item securely in newspaper or a paper bag.\n2. Mark or label the wrapped packet clearly so sanitation workers can handle it safely.\n3. Never mix it with wet compostable waste or dry recyclables — dispose of it separately according to your **local municipal guidelines**.`,
        actions: [{ label: 'Open Learning Hub', action: 'open-learning' }],
        suggestions: ['How to segregate waste?', 'What is e-waste?'],
      };
    }
    return {
      text: `**Sanitary Waste ko Safely Dispose kaise karein?** 🩹🚮\n\n**Examples:** Used sanitary pads, diapers, bandages, cotton, aur used masks.\n\n**Sahi Tarika:**\n1. Ise akhbar (newspaper) ya paper bag mein achhe se lapet kar band karein.\n2. Packet par clear mark/label lagayein taaki safai karmachari safely handle kar sakein.\n3. Ise kabhi geela kachra (compost) ya sookha recyclable kachra mein na milayein — apni **local municipal guidelines** ke hisaab se alag bin/collection mein dein.`,
      actions: [{ label: 'Eco Learning Hub Dekhein', action: 'open-learning' }],
      suggestions: ['Waste segregation kaise karein?', 'E-waste kya hota hai?'],
    };
  }

  // 9. Recycling
  if (/(recycl|रीसाइक्लिंग|रीसाइकल)/.test(q) && !/(sell|bech|points)/.test(q)) {
    if (lang === 'hi') {
      return {
        text: `**रीसाइक्लिंग (Recycling) क्या है?** ♻️\n\nबेकार सूखे कचरे को प्रोसेस करके फिर से उपयोगी नए उत्पाद बनाने की प्रक्रिया को **रीसाइक्लिंग** कहते हैं।\n\n**उदाहरण:**\n• प्लास्टिक की बोतलें व डिब्बे → नए फाइबर, पाइप या बोतलें\n• पुराने अखबार और गत्ता (Cardboard) → नया कागज़ व पैकेजिंग\n• कांच की बोतलें और एल्युमीनियम कैन → नए बर्तन व कंटेनर\n\n💡 **टिप:** रीसाइकल होने वाली चीज़ों को साफ और सूखा रखें, और Wastify पर **Sell Waste** से इन्हें बेचकर पॉइंट्स कमाएं!`,
        actions: [{ label: 'Sell Waste पर जाएं', action: 'open-recyclable' }],
        suggestions: ['कम्पोस्टिंग क्या है?', 'प्लास्टिक जलाने के नुकसान बताओ'],
      };
    }
    if (lang === 'en') {
      return {
        text: `**What is Recycling?** ♻️\n\nRecycling is the process of collecting and processing dry waste materials into brand-new usable products instead of throwing them away.\n\n**Examples:**\n• Plastic bottles & containers → recycled fibers, pipes, and packaging\n• Newspapers & cardboard → new paper and boxes\n• Glass jars & metal cans → new containers and metal products\n\n💡 **Tip:** Keep recyclables clean and dry (free from food residue), and list them on Wastify's **Sell Waste** tab to earn Reward Points!`,
        actions: [{ label: 'Go to Sell Waste', action: 'open-recyclable' }],
        suggestions: ['What is composting?', 'Why is burning plastic harmful?'],
      };
    }
    return {
      text: `**Recycling kya hoti hai?** ♻️\n\nSookhe aur bekar saman ko process karke naye upyogi products banane ko **Recycling** kehte hain.\n\n**Examples:**\n• Plastic bottles & containers → naye fibers, pipes, aur packaging\n• Purane akhbar & cardboard → naya kagaz aur boxes\n• Glass & metal cans → naye metal/glass products\n\n💡 **Tip:** Recyclable items ko saaf aur sookha rakhein, aur Wastify par **Sell Waste** karke Reward Points kamayein!`,
      actions: [{ label: 'Sell Waste par Jayein', action: 'open-recyclable' }],
      suggestions: ['Composting kya hota hai?', 'Plastic jalane ke nuksan kya hain?'],
    };
  }

  // 10. Waste Segregation & Local Municipal Guidelines on Bin Colors
  if (
    /(geela|gila|wet|sookha|sukha|dry|segregat|alag|bin|dustbin|green|blue|red|डस्टबिन|अलग)/.test(
      q
    )
  ) {
    if (lang === 'hi') {
      return {
        text: `**कचरा अलग करना (Waste Segregation):** 🗑️\n\n1. **गीला / जैविक कचरा (Wet Waste):** सब्जियों-फलों के छिलके, बचा खाना, चाय पत्ती, फूल। *(इससे कम्पोस्ट खाद बनती है।)*\n2. **सूखा / रीसाइकल कचरा (Dry Waste):** प्लास्टिक की बोतलें, कागज, गत्ता, कांच, धातु। *(इसे **Sell Waste** पर बेच सकते हैं।)*\n3. **सैनिटरी और खतरनाक कचरा (Sanitary / Hazardous):** डायपर, सैनिटरी पैड, पट्टियाँ, बैटरियाँ, दवाइयाँ, ई-वेस्ट।\n\n🏛️ **डस्टबिन के रंग (Local Municipal Guidelines):**\nडस्टबिन के रंग हर शहर में एक जैसे नहीं होते — कई जगह गीले के लिए हरा (Green), सूखे के लिए नीला (Blue) और सैनिटरी/खतरनाक कचरे के लिए लाल/पीला/काला रंग उपयोग होता है। **कृपया अपने स्थानीय नगर निगम (Local Municipality) के दिशानिर्देश और बिन लेबल का पालन करें।**`,
        actions: [{ label: 'Eco Learning Hub देखें', action: 'open-learning' }],
        suggestions: ['कम्पोस्टिंग क्या है?', 'प्लास्टिक जलाने के नुकसान बताओ'],
      };
    }
    if (lang === 'en') {
      return {
        text: `**How to Segregate Waste Properly:** 🗑️\n\n1. **Wet / Organic Waste:** Fruit & vegetable peels, leftover food, tea leaves, garden trimmings. *(Used for composting.)*\n2. **Dry / Recyclable Waste:** Clean plastic bottles, newspapers, cardboard, glass, metal cans. *(Can be sold via **Sell Waste**.)*\n3. **Sanitary & Hazardous Waste:** Diapers, sanitary pads, bandages, expired medicines, batteries, e-waste. *(Wrap & dispose separately.)*\n\n🏛️ **Note on Dustbin Colors:**\nBin color rules can vary by city/region (many cities use Green for wet, Blue for dry, and Red/Yellow/Black for sanitary or hazardous waste). **Always follow your local municipal guidelines and bin labels.**`,
        actions: [{ label: 'Open Learning Hub', action: 'open-learning' }],
        suggestions: ['What is composting?', 'Why is burning plastic harmful?'],
      };
    }
    return {
      text: `**Waste Segregation (Kachra Alag Karna):** 🗑️\n\n1. **Geela Kachra (Wet / Organic):** Sabzi-phal ke chhilke, bacha khana, chai patti, phool-patte. *(Isse compost banta hai.)*\n2. **Sookha Kachra (Dry / Recyclable):** Plastic bottles, kagaz, cardboard, glass, metal. *(Ise **Sell Waste** par bech sakte hain.)*\n3. **Sanitary & Hazardous Waste:** Diapers, sanitary pads, bandages, purani batteries, dawaiyan, e-waste. *(Alag wrap karke dein.)*\n\n🏛️ **Dustbin Colors (Local Municipal Guidelines):**\nHar shehar mein dustbin ke rang ek jaise nahi hote — aksar Geela (Green), Sookha (Blue) aur Sanitary/Hazardous (Red/Yellow/Black) use hota hai, lekin **hamesha apni local municipality (nagar nigam) ki guidelines aur bin labels follow karein.**`,
      actions: [{ label: 'Eco Learning Hub Dekhein', action: 'open-learning' }],
      suggestions: ['Composting kya hota hai?', 'Plastic jalane ke nuksan kya hain?'],
    };
  }

  // 11. Sell Waste / Earn Points
  if (/(sell|bech|bechna|scrap|kabadi|kabaad|points|reward|earn|बेच|कबाड़)/.test(q)) {
    if (lang === 'hi') {
      return {
        text: `**कचरा बेचकर Reward Points कैसे कमाएं?** ♻️💰\n\n1. **"Sell Waste"** बटन पर क्लिक करें।\n2. श्रेणी चुनें (Plastic, Paper, Metal, Glass, E-Waste आदि)।\n3. वजन (kg) दर्ज करें — आपकी GPS लोकेशन अपने आप जुड़ जाएगी।\n4. कलेक्शन पूरा होने पर आपको **Reward Points** मिलते हैं!\n\n🏆 आपके पास अभी **${ctx.totalPoints} Reward Points** हैं।`,
        actions: [{ label: 'Sell Waste खोलें', action: 'open-recyclable' }],
        suggestions: ['कचरा अलग कैसे करें?', 'मेरा स्टेटस दिखाओ'],
      };
    }
    if (lang === 'en') {
      return {
        text: `**How to Sell Recyclable Waste & Earn Points:** ♻️💰\n\n1. Click **"Sell Waste"** on your dashboard.\n2. Select the waste category (Plastic, Paper, Metal, Glass, E-Waste, etc.).\n3. Enter approximate weight (kg) — GPS location is tagged automatically.\n4. Once collected by an NGO or dealer, you earn **Reward Points**!\n\n🏆 Your current balance: **${ctx.totalPoints} Reward Points**.`,
        actions: [{ label: 'Open Sell Waste', action: 'open-recyclable' }],
        suggestions: ['How to segregate waste?', 'Show my status and points'],
      };
    }
    return {
      text: `**Waste Sell karke Reward Points kaise kamayein?** ♻️💰\n\n1. **"Sell Waste"** button par click karein.\n2. Category chunein (Plastic, Paper, Metal, Glass, E-Waste, etc.).\n3. Quantity (kg) bharein — GPS location auto-tag ho jayegi.\n4. NGO ya scrap dealer ke collect karne par aapko **Reward Points** milte hain!\n\n🏆 Aapke paas abhi **${ctx.totalPoints} Reward Points** hain.`,
      actions: [{ label: 'Sell Waste Kholo', action: 'open-recyclable' }],
      suggestions: ['Waste segregation kaise karein?', 'Mera status aur points dikhao'],
    };
  }

  // 12. Donate Food
  if (/(food|khana|bhojan|donate|donation|ngo|surplus|खाना|दान)/.test(q)) {
    if (lang === 'hi') {
      return {
        text: `**अतिरिक्त भोजन (Surplus Food) दान कैसे करें?** 🍱🤝\n\n1. **"Donate Food"** बटन पर क्लिक करें।\n2. भोजन का प्रकार, मात्रा और बनाने का समय दर्ज करें, तथा ताजगी की पुष्टि करें।\n3. सबमिट करने पर **4-अंकों का Secret OTP** मिलेगा।\n4. जब NGO वॉलंटियर आएं, फोटो प्रूफ देखकर उन्हें OTP दें।`,
        actions: [{ label: 'Donate Food खोलें', action: 'open-food' }],
        suggestions: ['शिकायत कैसे करें?', 'मेरा स्टेटस दिखाओ'],
      };
    }
    if (lang === 'en') {
      return {
        text: `**How to Donate Surplus Food:** 🍱🤝\n\n1. Click **"Donate Food"** on your dashboard.\n2. Enter food type, quantity, preparation time, and confirm freshness.\n3. You will get a **4-digit Secret OTP**.\n4. Verify the NGO volunteer's pickup photo and share the OTP at handover.`,
        actions: [{ label: 'Open Donate Food', action: 'open-food' }],
        suggestions: ['How to file a complaint?', 'Show my status and points'],
      };
    }
    return {
      text: `**Surplus Food Donate kaise karein?** 🍱🤝\n\n1. **"Donate Food"** button par click karein.\n2. Khane ka type, quantity aur banne ka samay bharein, aur freshness confirm karein.\n3. Submit karte hi **4-digit Secret OTP** milega.\n4. NGO volunteer ke aane par pickup photo verify karke unhe OTP dein.`,
      actions: [{ label: 'Donate Food Kholo', action: 'open-food' }],
      suggestions: ['Complaint kaise karein?', 'Mera status aur points dikhao'],
    };
  }

  // 13. What is waste & waste management
  if (
    /(waste kya|what is waste|kachra kya|waste management|prabandhan|3r|reduce|reuse|कचरा क्या|अपशिष्ट)/.test(
      q
    )
  ) {
    if (lang === 'hi') {
      return {
        text: `**कचरा (Waste) और कचरा प्रबंधन (Waste Management) क्या है?** 🌱\n\n**कचरा:** उपयोग के बाद बचने वाली अनुपयोगी सामग्री (जैसे रसोई का कचरा, प्लास्टिक, कागज़, पुराना इलेक्ट्रॉनिक्स)।\n\n**कचरा प्रबंधन:** कचरे को सही ढंग से **अलग करने, एकत्र करने, रीसाइकल/कम्पोस्ट करने और सुरक्षित निपटाने** की प्रक्रिया।\n\n**3R नियम:**\n1. **Reduce (कम करें):** सिंगल-यूज़ प्लास्टिक कम इस्तेमाल करें (जैसे कपड़े का थैला ले जाएं)।\n2. **Reuse (पुनः उपयोग):** कांच के जार, डिब्बे और बैग दोबारा इस्तेमाल करें।\n3. **Recycle (रीसाइकल):** कागज़, प्लास्टिक, धातु को रीसाइक्लिंग के लिए दें।`,
        actions: [{ label: 'Learning Hub खोलें', action: 'open-learning' }],
        suggestions: ['कचरा अलग कैसे करें?', 'प्लास्टिक जलाने के नुकसान बताओ'],
      };
    }
    if (lang === 'en') {
      return {
        text: `**What is Waste & Waste Management?** 🌱\n\n**Waste:** Any unwanted or discarded material after use (kitchen scraps, plastic wrappers, paper, broken electronics).\n\n**Waste Management:** The process of **segregating, collecting, recycling, composting, and safely disposing** of waste to protect health and the environment.\n\n**The 3Rs:**\n1. **Reduce:** Cut down single-use items (carry a cloth bag).\n2. **Reuse:** Reuse jars, bottles, and containers.\n3. **Recycle:** Send paper, plastic, glass, and metal for recycling.`,
        actions: [{ label: 'Open Learning Hub', action: 'open-learning' }],
        suggestions: ['How to segregate waste?', 'Why is burning plastic harmful?'],
      };
    }
    return {
      text: `**Waste (Kachra) aur Waste Management kya hai?** 🌱\n\n**Waste:** Upyog ke baad bachne wala bekar saman (jaise kitchen waste, plastic wrappers, kagaz, purane electronics).\n\n**Waste Management:** Kachre ko sahi tarike se **segregate (alag), collect, recycle, compost aur safely dispose** karne ki prakriya.\n\n**3R Rule:**\n1. **Reduce:** Single-use plastic kam karein (kapde ka thaila use karein).\n2. **Reuse:** Glass jars, dabbe aur bags dobara istemal karein.\n3. **Recycle:** Paper, plastic aur metal ko recycling ke liye dein.`,
      actions: [{ label: 'Learning Hub Kholo', action: 'open-learning' }],
      suggestions: ['Waste segregation kaise karein?', 'Plastic jalane ke nuksan kya hain?'],
    };
  }

  // 14. Learning Hub / Games
  if (/(learn|learning|game|games|quiz|certificate|padhai|seekh|hub|सीख|गेम)/.test(q)) {
    return {
      text:
        lang === 'hi'
          ? `**Eco Learning Hub & Games:** 📚🎮\nयहाँ आप कचरा प्रबंधन के आसान पाठ पढ़ सकते हैं, इंटरैक्टिव गेम खेल सकते हैं और सर्टिफिकेट प्राप्त कर सकते हैं।`
          : lang === 'en'
          ? `**Eco Learning Hub & Games:** 📚🎮\nExplore interactive waste management lessons, play waste-sorting games, and earn completion certificates!`
          : `**Eco Learning Hub & Games:** 📚🎮\nYahan aap waste management lessons padh sakte hain, sorting games khel sakte hain, aur certificates jeet sakte hain!`,
      actions: [{ label: lang === 'en' ? 'Open Learning Hub' : 'Learning Hub Kholo', action: 'open-learning' }],
      suggestions: QUICK_SUGGESTIONS.slice(0, 3),
    };
  }

  // 15. Website Guide
  if (/(website|app|wastify|kaise chalate|kaise use|how to use|help|madad|feature|वेबसाइट|मदद)/.test(q)) {
    const liveSummary = `\n\n📊 **Live Data:** ${pendingCount} Pending | ${inProgressCount} In-Progress | ${resolvedCount} Resolved | ${ctx.totalPoints} Points | ${ctx.vehicles.length} Active Trucks`;
    if (lang === 'hi') {
      return {
        text: `**Wastify वेबसाइट कैसे चलाएं?** 🌐\n\n1. **Report Waste:** कचरे की शिकायत GPS के साथ दर्ज करें।\n2. **Track Driver:** कचरे वाली गाड़ी की लाइव GPS स्थिति देखें।\n3. **Sell Waste:** रीसाइकल होने वाला कचरा बेचकर पॉइंट्स कमाएं।\n4. **Donate Food:** ताज़ा बचा हुआ खाना NGO को दान करें।\n5. **Learning Hub:** कचरा प्रबंधन सीखें और सर्टिफिकेट पाएं।${liveSummary}`,
        suggestions: ['कचरे वाली गाड़ी कब आएगी?', 'शिकायत कैसे करें?'],
      };
    }
    if (lang === 'en') {
      return {
        text: `**How to Use Wastify:** 🌐\n\n1. **Report Waste:** File GPS-tagged waste complaints and get a pickup OTP.\n2. **Track Driver:** View live GPS locations of active collection trucks.\n3. **Sell Waste:** List recyclables (plastic, paper, metal, e-waste) to earn Reward Points.\n4. **Donate Food:** Share fresh surplus food with verified NGOs.\n5. **Learning Hub:** Complete lessons and games to earn certificates.${liveSummary}`,
        suggestions: ['Where is the garbage truck?', 'How to file a complaint?'],
      };
    }
    return {
      text: `**Wastify Website Kaise Chalayein?** 🌐\n\n1. **Report Waste:** Kachre ki complaint GPS ke saath darj karein.\n2. **Track Driver:** Active garbage trucks ki live GPS location dekhein.\n3. **Sell Waste:** Plastic, paper, metal, e-waste bechkar Reward Points kamayein.\n4. **Donate Food:** Fresh surplus food NGOs ko donate karein.\n5. **Learning Hub:** Lessons aur games complete karke certificate paayein.${liveSummary}`,
      suggestions: ['Kachre wali gaadi kab aayegi?', 'Complaint kaise karein?'],
    };
  }

  // Fallback
  if (lang === 'hi') {
    return {
      text: `मैं आपका सवाल पूरी तरह समझ नहीं पाया। 🙂 आप मुझसे **हिंदी, English या Hinglish** में पूछ सकते हैं:\n• प्लास्टिक जलाने के नुकसान\n• कचरा अलग करना (Segregation), रीसाइक्लिंग, कम्पोस्टिंग, ई-वेस्ट, सैनिटरी वेस्ट\n• कचरे वाली गाड़ी की लाइव स्थिति\n• शिकायत कैसे करें या मेरा डैशबोर्ड स्टेटस`,
      suggestions: [
        'कचरे वाली गाड़ी कब आएगी?',
        'प्लास्टिक जलाने के नुकसान बताओ',
        'मेरा स्टेटस दिखाओ',
      ],
    };
  }
  if (lang === 'en') {
    return {
      text: `I didn't quite catch that. 🙂 You can ask me in **English, Hindi, or Hinglish** about:\n• Why burning plastic is harmful\n• Waste segregation, recycling, composting, e-waste, and sanitary waste\n• Live truck status & how to file a complaint\n• Your real-time complaints and reward points`,
      suggestions: [
        'Where is the garbage truck?',
        'Why is burning plastic harmful?',
        'Show my status and points',
      ],
    };
  }
  return {
    text: `Maaf kijiye, main aapka sawal poori tarah samajh nahi paaya. 🙂 Aap **Hindi, English ya Hinglish** mein pooch sakte hain:\n• Plastic jalane ke nuksan\n• Waste segregation, recycling, composting, e-waste, sanitary waste\n• Kachre wali gaadi ki live status\n• Complaint kaise karein ya mera dashboard status`,
    suggestions: QUICK_SUGGESTIONS.slice(0, 4),
  };
}

export function CitizenChatbot({
  citizenName,
  vehicles,
  userLocation,
  reports,
  totalPoints,
  onAction,
}: CitizenChatbotProps) {
  const { t } = useLanguage();
  const [isOpen, setIsOpen] = useState(false);
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      sender: 'bot',
      text: `Namaste ${citizenName}! 🌱 Main **Wastify AI Sahayak** hoon.\n\nAap **Hindi, English ya Hinglish** mein pooch sakte hain:\n• Waste Management (Segregation, Composting, Recycling, E-Waste, Sanitary Waste, Plastic jalane ke nuksan)\n• Live Truck Status & Website Guide\n• Aapke real Pending/Resolved complaints & Reward Points`,
      timestamp: new Date(),
      suggestions: QUICK_SUGGESTIONS.slice(0, 4),
    },
  ]);

  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isOpen]);

  useEffect(() => {
    function handleOpenChatbot() {
      setIsOpen(true);
    }
    window.addEventListener('open-citizen-chatbot', handleOpenChatbot);
    return () => window.removeEventListener('open-citizen-chatbot', handleOpenChatbot);
  }, []);

  const handleSend = (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text) return;

    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      sender: 'user',
      text,
      timestamp: new Date(),
    };

    const reply = generateBotResponse(text, {
      citizenName,
      vehicles,
      userLocation,
      reports,
      totalPoints,
    });

    const botMsg: ChatMessage = {
      id: `bot-${Date.now() + 1}`,
      sender: 'bot',
      text: reply.text,
      timestamp: new Date(),
      actions: reply.actions,
      suggestions: reply.suggestions,
    };

    setMessages((prev) => [...prev, userMsg, botMsg]);
    if (!textOverride) setInput('');
  };

  const handleReset = () => {
    setMessages([
      {
        id: `welcome-${Date.now()}`,
        sender: 'bot',
        text: `Chat reset ho gayi hai! 🌱 Boliye ${citizenName}, main aapki kya madad kar sakta hoon?`,
        timestamp: new Date(),
        suggestions: QUICK_SUGGESTIONS.slice(0, 4),
      },
    ]);
  };

  const getActionIcon = (action: ChatbotAction) => {
    switch (action) {
      case 'open-report':
        return <Trash2 className="h-3.5 w-3.5" />;
      case 'open-tracking':
        return <Truck className="h-3.5 w-3.5" />;
      case 'open-recyclable':
        return <Coins className="h-3.5 w-3.5" />;
      case 'open-food':
        return <Utensils className="h-3.5 w-3.5" />;
      case 'open-learning':
        return <BookOpen className="h-3.5 w-3.5" />;
    }
  };

  // Render simple **bold** and *italic* markdown safely
  const renderFormattedText = (text: string) => {
    return text.split('\n').map((line, idx) => {
      const parts = line.split(/(\*\*.*?\*\*|\*[^*]+?\*)/g);
      return (
        <p key={idx} className={idx > 0 ? 'mt-1' : ''}>
          {parts.map((part, pIdx) => {
            if (part.startsWith('**') && part.endsWith('**')) {
              return (
                <strong key={pIdx} className="font-bold">
                  {part.slice(2, -2)}
                </strong>
              );
            }
            if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
              return (
                <em key={pIdx} className="italic">
                  {part.slice(1, -1)}
                </em>
              );
            }
            return <span key={pIdx}>{part}</span>;
          })}
        </p>
      );
    });
  };

  return (
    <div className="fixed bottom-5 right-5 z-50 flex flex-col items-end">
      {/* Chat Window */}
      {isOpen && (
        <div className="mb-3 flex h-[520px] max-h-[80vh] w-[92vw] max-w-[390px] flex-col overflow-hidden rounded-3xl border border-emerald-200 bg-white shadow-2xl shadow-emerald-950/20">
          {/* Header */}
          <div className="flex items-center justify-between bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-700 px-4 py-3.5 text-white">
            <div className="flex items-center gap-2.5">
              <div className="relative flex h-10 w-10 items-center justify-center rounded-2xl bg-white/20 backdrop-blur-sm">
                <Bot className="h-5 w-5 text-white" />
                <span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-emerald-700 bg-lime-400" />
              </div>
              <div>
                <h3 className="text-sm font-extrabold leading-tight flex items-center gap-1.5">
                  Wastify AI Sahayak
                  <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                </h3>
                <p className="text-[11px] text-emerald-100">
                  Hindi • English • Hinglish
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleReset}
                title="Reset chat"
                className="rounded-xl p-1.5 text-emerald-100 hover:bg-white/15 hover:text-white transition-colors cursor-pointer"
              >
                <RotateCcw className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                title="Close chat"
                className="rounded-xl p-1.5 text-emerald-100 hover:bg-white/15 hover:text-white transition-colors cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto bg-slate-50/70 p-4 space-y-3.5">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${
                  msg.sender === 'user' ? 'items-end' : 'items-start'
                }`}
              >
                <div
                  className={`flex max-w-[88%] items-end gap-2 ${
                    msg.sender === 'user' ? 'flex-row-reverse' : 'flex-row'
                  }`}
                >
                  <div
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
                      msg.sender === 'user'
                        ? 'bg-emerald-600 text-white'
                        : 'bg-teal-100 text-teal-700'
                    }`}
                  >
                    {msg.sender === 'user' ? (
                      <User className="h-3.5 w-3.5" />
                    ) : (
                      <Bot className="h-3.5 w-3.5" />
                    )}
                  </div>
                  <div
                    className={`rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed shadow-xs ${
                      msg.sender === 'user'
                        ? 'rounded-br-sm bg-emerald-600 text-white'
                        : 'rounded-bl-sm border border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    {renderFormattedText(msg.text)}
                  </div>
                </div>

                {/* Action buttons inside bot response */}
                {msg.sender === 'bot' && msg.actions && msg.actions.length > 0 && (
                  <div className="mt-2 ml-9 flex flex-wrap gap-1.5">
                    {msg.actions.map((act, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => {
                          onAction(act.action);
                          setIsOpen(false);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-[11px] font-bold text-white shadow-xs hover:bg-emerald-700 transition-colors cursor-pointer"
                      >
                        {getActionIcon(act.action)}
                        <span>{act.label}</span>
                      </button>
                    ))}
                  </div>
                )}

                {/* Quick reply chips */}
                {msg.sender === 'bot' && msg.suggestions && msg.suggestions.length > 0 && (
                  <div className="mt-2 ml-9 flex flex-wrap gap-1.5">
                    {msg.suggestions.map((sug, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => handleSend(sug)}
                        className="rounded-full border border-emerald-200 bg-emerald-50/80 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 transition-colors cursor-pointer"
                      >
                        {sug}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
            <div ref={messagesEndRef} />
          </div>

          {/* Input Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSend();
            }}
            className="flex items-center gap-2 border-t border-slate-200 bg-white p-3"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Poochhein (Hindi / English / Hinglish)..."
              className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-800 placeholder:text-slate-400 focus:border-emerald-500 focus:bg-white focus:outline-none"
            />
            <button
              type="submit"
              disabled={!input.trim()}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-xs hover:bg-emerald-700 disabled:opacity-40 transition-colors cursor-pointer"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        </div>
      )}

      {/* Floating Toggle Button */}
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className="group flex items-center gap-2.5 rounded-full bg-gradient-to-r from-emerald-600 to-teal-600 px-4 py-3 text-white shadow-lg shadow-emerald-900/25 hover:from-emerald-700 hover:to-teal-700 active:scale-95 transition-all cursor-pointer"
      >
        <div className="relative">
          {isOpen ? <X className="h-5 w-5" /> : <Bot className="h-5 w-5" />}
          {!isOpen && (
            <span className="absolute -right-1 -top-1 flex h-2.5 w-2.5">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-lime-300 opacity-75" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-lime-400" />
            </span>
          )}
        </div>
        <span className="text-xs font-bold tracking-wide">
          {isOpen ? t('citizen.closeAi') : t('citizen.askAi')}
        </span>
      </button>
    </div>
  );
}
