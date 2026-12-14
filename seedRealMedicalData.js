import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import mongoose from "mongoose";
import connectionDB from "./config/dbConnection.js";
import { BannerAdd } from "./models/bannerAddModel.js";
import { Category } from "./models/categoryModels.js";
import { SubCategory } from "./models/subCategoryModel.js";
import { Supplier } from "./models/supplierModel.js";
import { Generic } from "./models/genericModel.js";
import { Products } from "./models/productModel.js";
import { User } from "./models/userModel.js";
import { Admin } from "./models/adminModel.js";
import { Retailer } from "./models/retailerModel.js";
import { slugify, buildProductSeo } from "./utils/seoHelper.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.join(__dirname, ".env") });

// Curated Wikimedia Commons real pharmacy & medical photography URLs
const RAW_IMAGES = {
  // Banners (landscape pharmacy & medical themes)
  bannerPharmacy:
    "https://upload.wikimedia.org/wikipedia/commons/2/2a/Modern_German_Pharmacy_%28Robotservice%29.jpg",
  bannerPharmacist:
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/b/b8/Pharmacist_in_the_pharmacy.jpg/1280px-Pharmacist_in_the_pharmacy.jpg",
  bannerDiagnostic:
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/d/de/Instrumentos_medicos_de_uso_en_Cardiolog%C3%ADa.jpg/1280px-Instrumentos_medicos_de_uso_en_Cardiolog%C3%ADa.jpg",
  bannerTablets:
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/d/d5/Pills_and_medicines_01.jpg/960px-Pills_and_medicines_01.jpg",
  bannerVitamins:
    "https://upload.wikimedia.org/wikipedia/commons/b/b9/Redoxon_Double_Action_Vitamin_C_standard_tablets_.jpg",

  // Product / Category imagery
  blister1:
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/1/14/Blister_of_tablets.jpg/1280px-Blister_of_tablets.jpg",
  blister2:
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/7/72/Doreta_75-650_mg_tbl.jpg/960px-Doreta_75-650_mg_tbl.jpg",
  blister3:
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/6/69/Palgotal_75_mg-650_mg_tbl.jpg/960px-Palgotal_75_mg-650_mg_tbl.jpg",
  blister4:
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/3/3b/2023_Doreta_75_mg_%2B_650_mg.jpg/960px-2023_Doreta_75_mg_%2B_650_mg.jpg",
  tabletsWhite:
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/b/b0/200mg_ibuprofen_tablets.jpg/1280px-200mg_ibuprofen_tablets.jpg",
  tabletsBottle:
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/9/99/Bottle_of_Ibuprofen_tablets_with_cap_removed_and_tablets_in_front.jpg/1280px-Bottle_of_Ibuprofen_tablets_with_cap_removed_and_tablets_in_front.jpg",
  capsules1:
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/b/b7/Capsules_Spilling_from_Bottle_%2834356373370%29.jpg/1280px-Capsules_Spilling_from_Bottle_%2834356373370%29.jpg",
  capsules2:
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/7/73/Pills_and_medicines_02.jpg/960px-Pills_and_medicines_02.jpg",
  capsules3:
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/4/40/Adderall_bottle_and_capsules.jpg/1280px-Adderall_bottle_and_capsules.jpg",
  antibioticPack:
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/1/15/Zithromax_%28Azithromycin%29_tablets.jpg/960px-Zithromax_%28Azithromycin%29_tablets.jpg",
  antibioticRx:
    "https://upload.wikimedia.org/wikipedia/commons/8/87/Azithromycin_antibiotics_prescription_8285637447_o.jpg",
  syrupBottle:
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/b/b2/Vintage_Turkish_pediatric_cough_syrup_bottle.png/960px-Vintage_Turkish_pediatric_cough_syrup_bottle.png",
  vitB:
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/6/66/B_vitamin_supplement_tablets.jpg/960px-B_vitamin_supplement_tablets.jpg",
  vitPrenatal:
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/4/42/Prenatal_vitamin_tablets.jpg/960px-Prenatal_vitamin_tablets.jpg",
  vitC:
    "https://upload.wikimedia.org/wikipedia/commons/1/18/ASCOMES_Vitamin_C_Tablet.jpg",
  bpMonitor:
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/3/3f/2017_Sfigmomanometr_elektroniczny.jpg/960px-2017_Sfigmomanometr_elektroniczny.jpg",
  bpAuto:
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/6/6d/Sphygmomanometer%2C_automatic_blood_pressure_monitor._Oscillometric_measurements%2C_millimeter_of_mercury_%28mmHg%29_unit.jpg/960px-Sphygmomanometer%2C_automatic_blood_pressure_monitor._Oscillometric_measurements%2C_millimeter_of_mercury_%28mmHg%29_unit.jpg",
  glucometer:
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/3/37/Capteur_de_glyc%C3%A9mie_pour_personnes_diab%C3%A9tiques.jpg/960px-Capteur_de_glyc%C3%A9mie_pour_personnes_diab%C3%A9tiques.jpg",
  insulinPen:
    "https://upload.wikimedia.org/wikipedia/commons/a/a8/Insulin_pen_2.JPG",
  thermometer:
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/d/df/DIGITAL_THERMOMETER.jpg/960px-DIGITAL_THERMOMETER.jpg",
  thermometer2:
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/1/16/2023_Elektroniczny_termometr_lekarski.jpg/960px-2023_Elektroniczny_termometr_lekarski.jpg",
  oximeter:
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/7/70/020220209_134149_pulse_oximeter.jpg/960px-020220209_134149_pulse_oximeter.jpg",
  nebulizer:
    "https://upload.wikimedia.org/wikipedia/commons/6/6b/Cetac_U5000AT%2B_U5000AT_Ultrasonic_Nebulizer_%2815982840172%29.jpg",
  inhaler:
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/6/64/Asthma_Inhaler_%2828962959030%29.jpg/1280px-Asthma_Inhaler_%2828962959030%29.jpg",
  firstAid:
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/3/3b/First_Aid_Kit_%28Frankfurt_am_Main%2C_18.02.2012%29.jpg/960px-First_Aid_Kit_%28Frankfurt_am_Main%2C_18.02.2012%29.jpg",
  bandage:
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/9/90/Two_medical_bandages.jpg/960px-Two_medical_bandages.jpg",
  sanitizer:
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/c/c7/Hand_sanitizer_dispenser.jpg/1280px-Hand_sanitizer_dispenser.jpg",
  cream:
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/f/f7/Cream_in_round_container.jpg/960px-Cream_in_round_container.jpg",
  eyeDrops:
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/d/d8/CVS_Health_Olopatadine_HCI_Eye_Drops.jpg/1920px-CVS_Health_Olopatadine_HCI_Eye_Drops.jpg",
  stethoscope:
    "https://upload.wikimedia.org/wikipedia/commons/a/a1/Stethoscope-2.jpg",
  mask:
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/b/b7/Man_with_a_protective_mask%2C_Czechia_April_2020_01.jpg/960px-Man_with_a_protective_mask%2C_Czechia_April_2020_01.jpg",
};

async function checkImageUrl(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url, {
      method: "HEAD",
      signal: controller.signal,
      headers: { "User-Agent": "MediSynthiaCatalogSeeder/1.0" },
    });
    if (res.ok) return true;
    const getRes = await fetch(url, {
      method: "GET",
      signal: controller.signal,
      headers: { "User-Agent": "MediSynthiaCatalogSeeder/1.0", Range: "bytes=0-1023" },
    });
    return getRes.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function verifyImagePool() {
  console.log("Verifying curated medical image URLs...");
  const entries = Object.entries(RAW_IMAGES);
  const results = await Promise.all(
    entries.map(async ([key, url]) => ({ key, url, ok: await checkImageUrl(url) }))
  );

  const verifiedMap = {};
  const workingUrls = results.filter((r) => r.ok).map((r) => r.url);
  if (workingUrls.length === 0) {
    throw new Error("No medical image URLs passed HTTP 200 verification.");
  }

  let fallbackIdx = 0;
  let passedCount = 0;
  for (const r of results) {
    if (r.ok) {
      verifiedMap[r.key] = r.url;
      passedCount++;
    } else {
      console.warn(`Image check failed for "${r.key}" (${r.url}); using verified fallback.`);
      verifiedMap[r.key] = workingUrls[fallbackIdx % workingUrls.length];
      fallbackIdx++;
    }
  }
  console.log(`Image verification complete: ${passedCount}/${entries.length} original URLs HTTP 200.`);
  return verifiedMap;
}

const CATEGORIES_DATA = [
  { name: "OTC Medicine", imgKey: "blister1", desc: "Everyday over-the-counter medicines for fever, pain, acidity, and allergy relief", discount: 5 },
  { name: "Prescription Medicine", imgKey: "antibioticPack", desc: "Doctor-prescribed antibiotics, cardiac, asthma, and chronic therapy medicines", discount: 0 },
  { name: "Vitamins & Supplements", imgKey: "vitB", desc: "Daily multivitamins, Vitamin C, Vitamin D3, calcium, zinc, and mineral boosters", discount: 8 },
  { name: "Diabetic Care", imgKey: "glucometer", desc: "Blood glucose meters, test strips, oral hypoglycemics, and insulin care supplies", discount: 5 },
  { name: "Medical Devices", imgKey: "bpMonitor", desc: "Certified blood pressure monitors, pulse oximeters, thermometers, and nebulizers", discount: 6 },
  { name: "Baby & Mother Care", imgKey: "vitPrenatal", desc: "Pediatric oral saline, syrups, prenatal vitamins, and gentle baby skin protection", discount: 5 },
  { name: "Personal & Skin Care", imgKey: "cream", desc: "Dermatologist-tested antifungal creams, topical ointments, and antiseptic washes", discount: 10 },
  { name: "First Aid & Surgical", imgKey: "firstAid", desc: "Sterile bandages, antiseptic solutions, surgical masks, and emergency wound kits", discount: 5 },
];

const SUBCATEGORIES_DATA = [
  { name: "Pain & Fever Relief", category: "OTC Medicine", imgKey: "blister2" },
  { name: "Gastric & Acidity", category: "OTC Medicine", imgKey: "capsules1" },
  { name: "Allergy & Cold", category: "OTC Medicine", imgKey: "tabletsWhite" },
  { name: "Cough & Respiratory Syrup", category: "OTC Medicine", imgKey: "syrupBottle" },
  { name: "Antibiotics", category: "Prescription Medicine", imgKey: "antibioticRx" },
  { name: "Heart & Blood Pressure", category: "Prescription Medicine", imgKey: "blister3" },
  { name: "Asthma & Inhalers", category: "Prescription Medicine", imgKey: "inhaler" },
  { name: "Eye & Ear Drops", category: "Prescription Medicine", imgKey: "eyeDrops" },
  { name: "Multivitamins & Minerals", category: "Vitamins & Supplements", imgKey: "vitB" },
  { name: "Calcium & Vitamin D", category: "Vitamins & Supplements", imgKey: "vitC" },
  { name: "Diabetes Medicines", category: "Diabetic Care", imgKey: "tabletsBottle" },
  { name: "Glucometers & Strips", category: "Diabetic Care", imgKey: "glucometer" },
  { name: "BP Monitors & Stethoscopes", category: "Medical Devices", imgKey: "bpAuto" },
  { name: "Thermometers & Oximeters", category: "Medical Devices", imgKey: "oximeter" },
  { name: "Nebulizers & Steam", category: "Medical Devices", imgKey: "nebulizer" },
  { name: "Pediatric Care & ORS", category: "Baby & Mother Care", imgKey: "syrupBottle" },
  { name: "Maternal Nutrition", category: "Baby & Mother Care", imgKey: "vitPrenatal" },
  { name: "Antifungal & Topical Creams", category: "Personal & Skin Care", imgKey: "cream" },
  { name: "Antiseptics & Sanitizers", category: "First Aid & Surgical", imgKey: "sanitizer" },
  { name: "Bandages & Masks", category: "First Aid & Surgical", imgKey: "bandage" },
];

const SUPPLIERS_DATA = [
  { name: "Square Pharmaceuticals PLC.", desc: "Bangladesh's leading pharmaceutical manufacturer delivering GMP-certified medicines.", imgKey: "bannerPharmacy" },
  { name: "Beximco Pharmaceuticals PLC.", desc: "US FDA & TGA approved manufacturer of high-quality branded generics and inhalers.", imgKey: "bannerTablets" },
  { name: "Incepta Pharmaceuticals Ltd.", desc: "Innovative research-driven healthcare company producing specialty formulations.", imgKey: "capsules2" },
  { name: "Renata PLC.", desc: "Trusted manufacturer of essential gastroenterology, CNS, and pediatric medicines.", imgKey: "vitB" },
  { name: "Healthcare Pharmaceuticals Ltd.", desc: "Modern EU-GMP standard pharmaceutical producer of PPIs and cardiac medicines.", imgKey: "capsules1" },
  { name: "ACI Limited", desc: "Leading consumer health, antiseptic, and pharmaceutical supplier across Bangladesh.", imgKey: "sanitizer" },
  { name: "Opsonin Pharma Ltd.", desc: "High-volume quality pharmaceutical products trusted by physicians nationwide.", imgKey: "blister1" },
  { name: "Eskayef Pharmaceuticals Ltd.", desc: "UK MHRA accredited manufacturer of antibiotics, respiratory, and wellness drugs.", imgKey: "antibioticPack" },
  { name: "Aristopharma Ltd.", desc: "Specialized ophthalmic, cardiovascular, and endocrine medicine manufacturer.", imgKey: "eyeDrops" },
  { name: "Omron & Roche Diagnostics", desc: "Precision digital blood pressure monitors, glucometers, and home diagnostics.", imgKey: "bpMonitor" },
];

const GENERICS_DATA = [
  "Paracetamol",
  "Paracetamol + Caffeine",
  "Esomeprazole",
  "Omeprazole",
  "Pantoprazole",
  "Rabeprazole Sodium",
  "Fexofenadine Hydrochloride",
  "Montelukast Sodium",
  "Cetirizine Hydrochloride",
  "Levocetirizine Dihydrochloride",
  "Ketotifen",
  "Azithromycin",
  "Cefixime Trihydrate",
  "Ciprofloxacin",
  "Amoxicillin + Clavulanic Acid",
  "Cefuroxime Axetil",
  "Metformin Hydrochloride",
  "Glimepiride",
  "Sitagliptin + Metformin",
  "Amlodipine",
  "Losartan Potassium",
  "Atorvastatin",
  "Clopidogrel",
  "Bisoprolol Fumarate",
  "Domperidone",
  "Naproxen + Esomeprazole",
  "Vitamin C (Ascorbic Acid)",
  "Vitamin D3 (Cholecalciferol)",
  "Calcium + Vitamin D3",
  "Zinc Sulfate Monohydrate",
  "Multivitamin & Multimineral",
  "Oral Rehydration Salts (ORS)",
  "Salbutamol",
  "Budesonide + Formoterol",
  "Chlorhexidine Gluconate",
  "Povidone-Iodine",
  "Miconazole + Hydrocortisone",
  "Mupirocin",
  "Loperamide",
  "Olopatadine Hydrochloride",
  "Medical Diagnostic Equipment",
  "Surgical & First Aid Consumable",
];

function buildProductsCatalog() {
  const stdStore = "Store in a cool and dry place below 30°C, protected from light and moisture. Keep out of reach of children.";

  return [
    // 1 - Pain & Fever Relief (OTC)
    {
      name: "Napa 500mg Tablet", generic: "Paracetamol", supplier: "Beximco Pharmaceuticals PLC.",
      category: "OTC Medicine", subCategory: "Pain & Fever Relief", strength: "500 mg", dose: "1-2 tablets every 4-6 hours",
      dosageForm: "Tablet", packSize: "10's Strip", unitPrice: 1.2, stripPrice: 12, packPriceInfo: "50 x 10: ৳ 600.00",
      price: 12, discount: 0, imgKey: "blister1", isMedicine: true, rx: false,
      indications: "Fever, mild to moderate pain including headache, toothache, earache, bodyache, myalgia, neuralgia, and post-vaccination fever.",
      pharmacology: "Paracetamol produces analgesia by elevation of the pain threshold and antipyresis through action on the hypothalamic heat-regulating center.",
      dosageAdmin: "Adults: 1–2 tablets every 4 to 6 hours (maximum 8 tablets daily). Children (6–12 years): ½ to 1 tablet 3–4 times daily.",
      interactions: "May enhance anticoagulant effect of warfarin with prolonged daily use. Metoclopramide increases absorption; colestyramine reduces absorption.",
      contra: "Known hypersensitivity to paracetamol and severe hepatic impairment.",
      sideEffect: "Usually mild and rare; occasional skin rashes or hematological reactions.",
      precautions: "Use with caution in patients with mild-to-moderate liver or kidney impairment or alcohol dependence.",
      pregnancy: "Considered safe at therapeutic doses during pregnancy and lactation when advised by a physician.",
    },
    {
      name: "Napa Extra 500mg+65mg Tablet", generic: "Paracetamol + Caffeine", supplier: "Beximco Pharmaceuticals PLC.",
      category: "OTC Medicine", subCategory: "Pain & Fever Relief", strength: "500 mg + 65 mg", dose: "1-2 tablets every 4-6 hours",
      dosageForm: "Tablet", packSize: "12's Strip", unitPrice: 2.5, stripPrice: 30, packPriceInfo: "11 x 12: ৳ 330.00",
      price: 30, discount: 5, imgKey: "blister2", isMedicine: true, rx: false,
      indications: "Headache, migraine, toothache, neuralgia, feverishness, period pain, sore throat, backache, and aches and pain of colds and flu.",
      pharmacology: "Combination of Paracetamol (analgesic & antipyretic) and Caffeine (xanthine derivative that boosts paracetamol permeation and raises cerebral vessel tone).",
      dosageAdmin: "Adult dose: 1–2 tablets every 4–6 hours. Maximum 8 tablets daily. Not recommended for children below 12 years.",
      interactions: "May reduce serum levels with anticonvulsants. Accelerated absorption with metoclopramide and domperidone. May enhance warfarin effect.",
      contra: "Severe renal impairment, viral hepatitis, or hypersensitivity to paracetamol or caffeine.",
      sideEffect: "Mild gastrointestinal upset, insomnia or restlessness due to caffeine; rare haematological reactions.",
      precautions: "Avoid excessive dietary caffeine (coffee, tea, energy drinks) while taking this medicine.",
      pregnancy: "High caffeine intake is not advised during pregnancy; consult a registered doctor.",
    },
    {
      name: "Napa Extend 665mg Tablet", generic: "Paracetamol", supplier: "Beximco Pharmaceuticals PLC.",
      category: "OTC Medicine", subCategory: "Pain & Fever Relief", strength: "665 mg", dose: "2 tablets every 8 hours",
      dosageForm: "Extended Release Tablet", packSize: "12's Strip", unitPrice: 2.0, stripPrice: 24, packPriceInfo: "15 x 12: ৳ 360.00",
      price: 24, discount: 0, imgKey: "blister4", isMedicine: true, rx: false,
      indications: "Osteoarthritis pain, muscular aches, back pain, and persistent fever requiring sustained 8-hour relief.",
      pharmacology: "Bi-layer sustained-release formulation providing rapid onset plus prolonged 8-hour analgesia.",
      dosageAdmin: "Adults and children over 12 years: 2 tablets swallowed whole every 6–8 hours (maximum 6 tablets in 24 hours).",
      interactions: "Warfarin, phenytoin, carbamazepine, metoclopramide.",
      contra: "Hypersensitivity to paracetamol or severe hepatic disease.",
      sideEffect: "Rare allergic skin reactions or mild GI discomfort.",
      precautions: "Swallow whole; do not crush or chew extended-release tablets.",
      pregnancy: "Use only under physician supervision.",
    },
    {
      name: "Ace 500mg Tablet", generic: "Paracetamol", supplier: "Square Pharmaceuticals PLC.",
      category: "OTC Medicine", subCategory: "Pain & Fever Relief", strength: "500 mg", dose: "1-2 tablets 3-4 times daily",
      dosageForm: "Tablet", packSize: "10's Strip", unitPrice: 1.2, stripPrice: 12, packPriceInfo: "50 x 10: ৳ 600.00",
      price: 12, discount: 0, imgKey: "tabletsWhite", isMedicine: true, rx: false,
      indications: "Fever, headache, migraine, muscle ache, dental pain, and common cold discomfort.",
      pharmacology: "Inhibits prostaglandin synthesis primarily in the central nervous system.",
      dosageAdmin: "Adults: 1–2 tablets every 4–6 hours up to 4 g/day.",
      interactions: "Chronic alcohol use and enzyme-inducing drugs increase hepatotoxicity risk.",
      contra: "Severe hepatic insufficiency or hypersensitivity.",
      sideEffect: "Minimal GI irritation; rare skin rash.",
      precautions: "Do not combine with other paracetamol-containing cold remedies.",
      pregnancy: "Safe at recommended therapeutic dose.",
    },
    {
      name: "Ace Plus 500mg+65mg Tablet", generic: "Paracetamol + Caffeine", supplier: "Square Pharmaceuticals PLC.",
      category: "OTC Medicine", subCategory: "Pain & Fever Relief", strength: "500 mg + 65 mg", dose: "1-2 tablets every 4-6 hours",
      dosageForm: "Tablet", packSize: "10's Strip", unitPrice: 2.5, stripPrice: 25, packPriceInfo: "20 x 10: ৳ 500.00",
      price: 25, discount: 5, imgKey: "blister3", isMedicine: true, rx: false,
      indications: "Tension headache, migraine, dysmenorrhea, toothache, and febrile conditions.",
      pharmacology: "Synergistic analgesic-antipyretic action enhanced by caffeine CNS alertness.",
      dosageAdmin: "Adults: 1–2 tablets every 4–6 hours; max 8 tablets daily.",
      interactions: "Warfarin, domperidone, barbiturates.",
      contra: "Hypersensitivity, severe liver or renal failure.",
      sideEffect: "Mild nervousness or palpitations if taken late at night.",
      precautions: "Not recommended for children under 12 years.",
      pregnancy: "Consult physician before use.",
    },
    {
      name: "Naprosyn Plus 500mg+20mg Tablet", generic: "Naproxen + Esomeprazole", supplier: "Beximco Pharmaceuticals PLC.",
      category: "Prescription Medicine", subCategory: "Pain & Fever Relief", strength: "500 mg + 20 mg", dose: "1 tablet twice daily",
      dosageForm: "Tablet", packSize: "10's Strip", unitPrice: 12.0, stripPrice: 120, packPriceInfo: "3 x 10: ৳ 360.00",
      price: 120, discount: 8, imgKey: "blister2", isMedicine: true, rx: true,
      indications: "Osteoarthritis, rheumatoid arthritis, ankylosing spondylitis, and acute musculoskeletal pain with gastric protection.",
      pharmacology: "Combines NSAID Naproxen with proton pump inhibitor Esomeprazole to reduce NSAID-associated gastric ulcers.",
      dosageAdmin: "1 tablet twice daily at least 30 minutes before meals; swallow whole.",
      interactions: "Clopidogrel, aspirin, ACE inhibitors, diuretics, lithium, methotrexate.",
      contra: "Active GI bleeding, severe heart failure, history of NSAID-induced asthma, third trimester of pregnancy.",
      sideEffect: "Dyspepsia, nausea, dizziness, peripheral edema.",
      precautions: "Use lowest effective dose for shortest duration in patients with cardiovascular or renal risk.",
      pregnancy: "Avoid in third trimester; consult physician during first two trimesters.",
    },

    // 2 - Gastric & Acidity
    {
      name: "Seclo 20mg Capsule", generic: "Omeprazole", supplier: "Square Pharmaceuticals PLC.",
      category: "OTC Medicine", subCategory: "Gastric & Acidity", strength: "20 mg", dose: "1 capsule once daily before meal",
      dosageForm: "Capsule", packSize: "10's Strip", unitPrice: 6.0, stripPrice: 60, packPriceInfo: "12 x 10: ৳ 720.00",
      price: 60, discount: 5, imgKey: "capsules1", isMedicine: true, rx: false,
      indications: "Gastric and duodenal ulcers, GERD, erosive esophagitis, heartburn, and Zollinger-Ellison syndrome.",
      pharmacology: "Selective proton pump inhibitor blocking H+/K+-ATPase in gastric parietal cells.",
      dosageAdmin: "20 mg once daily 30–60 minutes before breakfast for 4–8 weeks.",
      interactions: "May reduce clopidogrel activation and alter absorption of ketoconazole or iron salts.",
      contra: "Known hypersensitivity to omeprazole or benzimidazole derivatives.",
      sideEffect: "Headache, abdominal pain, mild nausea, diarrhea or constipation.",
      precautions: "Exclude gastric malignancy before starting long-term therapy.",
      pregnancy: "Use during pregnancy only if clearly needed.",
    },
    {
      name: "Seclo 40mg Capsule", generic: "Omeprazole", supplier: "Square Pharmaceuticals PLC.",
      category: "Prescription Medicine", subCategory: "Gastric & Acidity", strength: "40 mg", dose: "1 capsule once daily",
      dosageForm: "Capsule", packSize: "10's Strip", unitPrice: 9.0, stripPrice: 90, packPriceInfo: "6 x 10: ৳ 540.00",
      price: 90, discount: 5, imgKey: "capsules2", isMedicine: true, rx: true,
      indications: "Severe erosive esophagitis, refractory peptic ulcer, and Zollinger-Ellison syndrome.",
      pharmacology: "Sustained suppression of basal and stimulated gastric acid secretion.",
      dosageAdmin: "40 mg once daily before morning meal for 4–8 weeks.",
      interactions: "Clopidogrel, diazepam, warfarin, phenytoin.",
      contra: "Hypersensitivity to omeprazole.",
      sideEffect: "Mild headache, flatulence, nausea.",
      precautions: "Long-term use may increase risk of vitamin B12 deficiency and hypomagnesemia.",
      pregnancy: "Consult physician before use.",
    },
    {
      name: "Sergel 20mg Capsule", generic: "Esomeprazole", supplier: "Healthcare Pharmaceuticals Ltd.",
      category: "OTC Medicine", subCategory: "Gastric & Acidity", strength: "20 mg", dose: "1 capsule once daily",
      dosageForm: "Capsule", packSize: "10's Strip", unitPrice: 7.0, stripPrice: 70, packPriceInfo: "10 x 10: ৳ 700.00",
      price: 70, discount: 5, imgKey: "capsules3", isMedicine: true, rx: false,
      indications: "GERD, acid reflux, heartburn, NSAID-induced gastric ulcer prophylaxis, and H. pylori eradication regimen.",
      pharmacology: "S-isomer of omeprazole providing higher bioavailability and consistent 24-hour acid control.",
      dosageAdmin: "20 mg once daily 30 minutes before breakfast.",
      interactions: "Clopidogrel, atazanavir, digoxin, ketoconazole.",
      contra: "Hypersensitivity to esomeprazole or other PPIs.",
      sideEffect: "Headache, dry mouth, mild abdominal discomfort.",
      precautions: "Swallow capsule whole with water; do not crush pellets.",
      pregnancy: "Use under medical guidance.",
    },
    {
      name: "Sergel 40mg Capsule", generic: "Esomeprazole", supplier: "Healthcare Pharmaceuticals Ltd.",
      category: "Prescription Medicine", subCategory: "Gastric & Acidity", strength: "40 mg", dose: "1 capsule once daily",
      dosageForm: "Capsule", packSize: "10's Strip", unitPrice: 10.0, stripPrice: 100, packPriceInfo: "6 x 10: ৳ 600.00",
      price: 100, discount: 5, imgKey: "capsules1", isMedicine: true, rx: true,
      indications: "Healing of erosive esophagitis, H. pylori eradication (with antibiotics), and pathological hypersecretory conditions.",
      pharmacology: "Irreversible inhibition of H+/K+ ATPase proton pump in parietal cells.",
      dosageAdmin: "40 mg once daily before meal for 4–8 weeks.",
      interactions: "Methotrexate, tacrolimus, clopidogrel.",
      contra: "Known hypersensitivity to esomeprazole.",
      sideEffect: "Mild diarrhea, headache, nausea.",
      precautions: "Monitor magnesium and B12 levels on prolonged therapy.",
      pregnancy: "Consult doctor prior to use.",
    },
    {
      name: "Maxpro 20mg Tablet", generic: "Esomeprazole", supplier: "Renata PLC.",
      category: "OTC Medicine", subCategory: "Gastric & Acidity", strength: "20 mg", dose: "1 tablet once daily",
      dosageForm: "MUPS Tablet", packSize: "14's Strip", unitPrice: 7.0, stripPrice: 98, packPriceInfo: "6 x 14: ৳ 588.00",
      price: 98, discount: 6, imgKey: "blister1", isMedicine: true, rx: false,
      indications: "Acid reflux, heartburn, dyspepsia, and prevention of stress ulcers.",
      pharmacology: "Multiple-unit pellet system (MUPS) ensuring rapid dispersion and uniform enteric absorption.",
      dosageAdmin: "20 mg once daily 30 minutes prior to food.",
      interactions: "Clopidogrel, warfarin, iron preparations.",
      contra: "Hypersensitivity to substituted benzimidazoles.",
      sideEffect: "Occasional headache or mild nausea.",
      precautions: "Avoid concurrent alcohol and heavy spicy meals.",
      pregnancy: "Consult doctor.",
    },
    {
      name: "Maxpro 40mg Tablet", generic: "Esomeprazole", supplier: "Renata PLC.",
      category: "Prescription Medicine", subCategory: "Gastric & Acidity", strength: "40 mg", dose: "1 tablet once daily",
      dosageForm: "MUPS Tablet", packSize: "10's Strip", unitPrice: 10.0, stripPrice: 100, packPriceInfo: "6 x 10: ৳ 600.00",
      price: 100, discount: 5, imgKey: "blister3", isMedicine: true, rx: true,
      indications: "Moderate-to-severe GERD, peptic ulcer bleeding follow-up, and H. pylori triple therapy.",
      pharmacology: "Targeted suppression of gastric acid output.",
      dosageAdmin: "40 mg once daily before breakfast.",
      interactions: "Atazanavir, clopidogrel, cilostazol.",
      contra: "Hypersensitivity to esomeprazole.",
      sideEffect: "Mild constipation, headache.",
      precautions: "Take regularly at the same time each morning.",
      pregnancy: "Physician supervision advised.",
    },
    {
      name: "Panto 20mg Tablet", generic: "Pantoprazole", supplier: "Incepta Pharmaceuticals Ltd.",
      category: "OTC Medicine", subCategory: "Gastric & Acidity", strength: "20 mg", dose: "1 tablet before breakfast",
      dosageForm: "Enteric Coated Tablet", packSize: "14's Strip", unitPrice: 6.5, stripPrice: 91, packPriceInfo: "5 x 14: ৳ 455.00",
      price: 91, discount: 5, imgKey: "tabletsWhite", isMedicine: true, rx: false,
      indications: "Mild GERD, heartburn, acid regurgitation, and gastric protection.",
      pharmacology: "Selective PPI with minimal CYP450 interaction profile.",
      dosageAdmin: "20 mg once daily 30–60 minutes before breakfast.",
      interactions: "Atazanavir, ketoconazole, warfarin.",
      contra: "Hypersensitivity to pantoprazole.",
      sideEffect: "Mild headache or abdominal bloating.",
      precautions: "Swallow tablet intact; do not break or chew.",
      pregnancy: "Use only if potential benefit justifies risk.",
    },
    {
      name: "Finix 20mg Tablet", generic: "Rabeprazole Sodium", supplier: "Opsonin Pharma Ltd.",
      category: "OTC Medicine", subCategory: "Gastric & Acidity", strength: "20 mg", dose: "1 tablet once daily",
      dosageForm: "Tablet", packSize: "10's Strip", unitPrice: 7.0, stripPrice: 70, packPriceInfo: "10 x 10: ৳ 700.00",
      price: 70, discount: 5, imgKey: "blister4", isMedicine: true, rx: false,
      indications: "Active duodenal ulcer, benign gastric ulcer, symptomatic erosive GERD.",
      pharmacology: "Rapid-acting proton pump inhibitor suppressing both daytime and nocturnal acid secretion.",
      dosageAdmin: "20 mg once daily in the morning.",
      interactions: "Digoxin, ketoconazole, cyclosporine.",
      contra: "Hypersensitivity to rabeprazole.",
      sideEffect: "Mild dizziness, dry mouth, headache.",
      precautions: "Check hepatic function in severe liver disease.",
      pregnancy: "Not recommended without medical advice.",
    },
    {
      name: "Losectil 20mg Capsule", generic: "Omeprazole", supplier: "Eskayef Pharmaceuticals Ltd.",
      category: "OTC Medicine", subCategory: "Gastric & Acidity", strength: "20 mg", dose: "1 capsule once daily",
      dosageForm: "Capsule", packSize: "10's Strip", unitPrice: 5.5, stripPrice: 55, packPriceInfo: "10 x 10: ৳ 550.00",
      price: 55, discount: 0, imgKey: "capsules2", isMedicine: true, rx: false,
      indications: "Acidity, heartburn, peptic ulcer disease, and NSAID gastropathy.",
      pharmacology: "Inhibits gastric H+/K+ ATPase enzyme system.",
      dosageAdmin: "1 capsule daily before breakfast.",
      interactions: "Clopidogrel, phenytoin, warfarin.",
      contra: "Hypersensitivity to omeprazole.",
      sideEffect: "Mild nausea, headache.",
      precautions: "Complete the prescribed course for ulcer healing.",
      pregnancy: "Consult doctor.",
    },
    {
      name: "Omidon 10mg Tablet", generic: "Domperidone", supplier: "Incepta Pharmaceuticals Ltd.",
      category: "OTC Medicine", subCategory: "Gastric & Acidity", strength: "10 mg", dose: "1 tablet 15-30 min before meals",
      dosageForm: "Tablet", packSize: "10's Strip", unitPrice: 3.5, stripPrice: 35, packPriceInfo: "10 x 10: ৳ 350.00",
      price: 35, discount: 0, imgKey: "tabletsWhite", isMedicine: true, rx: false,
      indications: "Nausea, vomiting, post-prandial bloating, dyspepsia, and delayed gastric emptying.",
      pharmacology: "Peripheral dopamine D2 receptor antagonist enhancing upper GI motility and LES tone.",
      dosageAdmin: "Adults: 10 mg up to 3 times daily before meals.",
      interactions: "Ketoconazole, erythromycin, anticholinergics.",
      contra: "GI hemorrhage, mechanical obstruction, prolactinoma, moderate-severe hepatic impairment.",
      sideEffect: "Dry mouth, mild abdominal cramps, rare hyperprolactinemia.",
      precautions: "Avoid exceeding 30 mg/day and keep duration under 1 week unless prescribed.",
      pregnancy: "Avoid unless clearly directed by physician.",
    },

    // 3 - Allergy, Cold & Respiratory
    {
      name: "Fexo 120mg Tablet", generic: "Fexofenadine Hydrochloride", supplier: "Square Pharmaceuticals PLC.",
      category: "OTC Medicine", subCategory: "Allergy & Cold", strength: "120 mg", dose: "1 tablet once daily",
      dosageForm: "Tablet", packSize: "10's Strip", unitPrice: 9.0, stripPrice: 90, packPriceInfo: "5 x 10: ৳ 450.00",
      price: 90, discount: 5, imgKey: "blister1", isMedicine: true, rx: false,
      indications: "Seasonal allergic rhinitis (sneezing, runny nose, itchy eyes) and chronic urticaria.",
      pharmacology: "Non-sedating second-generation H1-receptor antagonist.",
      dosageAdmin: "Adults & children >=12 years: 120 mg once daily with water.",
      interactions: "Aluminum/magnesium antacids reduce absorption; separate by 2 hours. Avoid fruit juices right with dose.",
      contra: "Known hypersensitivity to fexofenadine.",
      sideEffect: "Occasional headache, mild drowsiness, or nausea.",
      precautions: "Use caution in elderly or renal impaired patients.",
      pregnancy: "Use only if prescribed.",
    },
    {
      name: "Fexo 180mg Tablet", generic: "Fexofenadine Hydrochloride", supplier: "Square Pharmaceuticals PLC.",
      category: "OTC Medicine", subCategory: "Allergy & Cold", strength: "180 mg", dose: "1 tablet once daily",
      dosageForm: "Tablet", packSize: "10's Strip", unitPrice: 11.0, stripPrice: 110, packPriceInfo: "5 x 10: ৳ 550.00",
      price: 110, discount: 5, imgKey: "blister2", isMedicine: true, rx: false,
      indications: "Chronic idiopathic urticaria, skin hives, itching, and severe allergic rhinitis.",
      pharmacology: "Selective peripheral H1-antihistamine without crossing blood-brain barrier.",
      dosageAdmin: "180 mg once daily with plain water.",
      interactions: "Antacids containing Al/Mg hydroxide, ketoconazole, erythromycin.",
      contra: "Hypersensitivity to fexofenadine.",
      sideEffect: "Rare headache or fatigue.",
      precautions: "Do not take with orange or grapefruit juice.",
      pregnancy: "Consult doctor.",
    },
    {
      name: "Alatrol 10mg Tablet", generic: "Cetirizine Hydrochloride", supplier: "Square Pharmaceuticals PLC.",
      category: "OTC Medicine", subCategory: "Allergy & Cold", strength: "10 mg", dose: "1 tablet at bedtime",
      dosageForm: "Tablet", packSize: "10's Strip", unitPrice: 3.0, stripPrice: 30, packPriceInfo: "10 x 10: ৳ 300.00",
      price: 30, discount: 0, imgKey: "tabletsWhite", isMedicine: true, rx: false,
      indications: "Perennial and seasonal allergic rhinitis, watery eyes, sneezing, and allergic skin rash.",
      pharmacology: "Potent H1-receptor antagonist with anti-allergic inflammatory modulation.",
      dosageAdmin: "Adults & children >=6 years: 10 mg once daily.",
      interactions: "Alcohol and CNS depressants may increase drowsiness.",
      contra: "Severe renal failure or hypersensitivity to cetirizine or hydroxyzine.",
      sideEffect: "Mild drowsiness, dry mouth, fatigue.",
      precautions: "Exercise caution when driving or operating machinery.",
      pregnancy: "Consult physician.",
    },
    {
      name: "Alcet 5mg Tablet", generic: "Levocetirizine Dihydrochloride", supplier: "Healthcare Pharmaceuticals Ltd.",
      category: "OTC Medicine", subCategory: "Allergy & Cold", strength: "5 mg", dose: "1 tablet once daily in the evening",
      dosageForm: "Tablet", packSize: "10's Strip", unitPrice: 4.5, stripPrice: 45, packPriceInfo: "10 x 10: ৳ 450.00",
      price: 45, discount: 5, imgKey: "blister3", isMedicine: true, rx: false,
      indications: "Allergic rhinitis, hay fever, sneezing, and chronic idiopathic urticaria.",
      pharmacology: "Active R-enantiomer of cetirizine with twice the affinity for H1 receptors and minimal sedation.",
      dosageAdmin: "Adults and children >=6 years: 5 mg once daily in the evening.",
      interactions: "CNS depressants, ritonavir, theophylline.",
      contra: "End-stage renal disease (CrCl <10 mL/min).",
      sideEffect: "Mild somnolence, dry mouth, fatigue.",
      precautions: "Reduce dose in moderate renal impairment.",
      pregnancy: "Use only if clearly needed.",
    },
    {
      name: "Monas 10mg Tablet", generic: "Montelukast Sodium", supplier: "ACME / Square / Healthcare Standard",
      category: "Prescription Medicine", subCategory: "Asthma & Inhalers", strength: "10 mg", dose: "1 tablet daily at bedtime",
      dosageForm: "Tablet", packSize: "10's Strip", unitPrice: 17.5, stripPrice: 175, packPriceInfo: "3 x 10: ৳ 525.00",
      price: 175, discount: 5, imgKey: "blister4", isMedicine: true, rx: true,
      indications: "Prophylaxis and chronic treatment of asthma, exercise-induced bronchoconstriction, and allergic rhinitis.",
      pharmacology: "Selective leukotriene receptor antagonist inhibiting cysteinyl leukotriene (CysLT1) mediated airway inflammation.",
      dosageAdmin: "Adults and adolescents >=15 years: 10 mg once daily in the evening.",
      interactions: "Phenobarbital and rifampicin may decrease montelukast plasma concentration.",
      contra: "Known hypersensitivity to montelukast.",
      sideEffect: "Headache, mild abdominal discomfort, rare mood or sleep changes.",
      precautions: "Not for acute asthma attacks; keep a fast-acting rescue inhaler available.",
      pregnancy: "Use during pregnancy only if clearly needed.",
    },
    {
      name: "Tofen 1mg Tablet", generic: "Ketotifen", supplier: "Beximco Pharmaceuticals PLC.",
      category: "OTC Medicine", subCategory: "Allergy & Cold", strength: "1 mg", dose: "1 tablet twice daily",
      dosageForm: "Tablet", packSize: "10's Strip", unitPrice: 3.5, stripPrice: 35, packPriceInfo: "10 x 10: ৳ 350.00",
      price: 35, discount: 0, imgKey: "tabletsWhite", isMedicine: true, rx: false,
      indications: "Prophylactic treatment of bronchial asthma, allergic bronchitis, and multisystem allergic disorders.",
      pharmacology: "Mast cell stabilizer and non-competitive H1 antihistamine preventing histamine release.",
      dosageAdmin: "Adults: 1 mg twice daily with food.",
      interactions: "Oral antidiabetics (rare thrombocytopenia), alcohol, sedatives.",
      contra: "Concurrent oral antidiabetic therapy without monitoring, hypersensitivity.",
      sideEffect: "Initial drowsiness, dry mouth, slight weight gain.",
      precautions: "May cause sedation during the first few days of therapy.",
      pregnancy: "Consult physician before use.",
    },
    {
      name: "Brodil Syrup 100ml", generic: "Salbutamol", supplier: "Beximco Pharmaceuticals PLC.",
      category: "OTC Medicine", subCategory: "Cough & Respiratory Syrup", strength: "2 mg/5 ml", dose: "5-10 ml 3 times daily",
      dosageForm: "Syrup", packSize: "100 ml Bottle", unitPrice: 45, stripPrice: 45, packPriceInfo: "100 ml Glass Bottle: ৳ 45.00",
      price: 45, discount: 0, imgKey: "syrupBottle", isMedicine: true, rx: false,
      indications: "Relief of bronchospasm in bronchial asthma, chronic bronchitis, and emphysema.",
      pharmacology: "Selective beta-2 adrenergic agonist relaxing bronchial smooth muscle.",
      dosageAdmin: "Adults: 10 ml (4 mg) 3–4 times daily. Children 2–6 years: 2.5–5 ml 3 times daily.",
      interactions: "Non-selective beta-blockers antagonize effect; monitor potassium with diuretics or steroids.",
      contra: "Hypersensitivity to salbutamol; threatened abortion.",
      sideEffect: "Fine hand tremor, mild palpitations, headache.",
      precautions: "Caution in hyperthyroidism, hypertension, and cardiac arrhythmias.",
      pregnancy: "Consult physician.",
    },
    {
      name: "Budesonide + Formoterol Inhaler 200mcg", generic: "Budesonide + Formoterol", supplier: "Beximco Pharmaceuticals PLC.",
      category: "Prescription Medicine", subCategory: "Asthma & Inhalers", strength: "200 mcg + 6 mcg", dose: "1-2 puffs twice daily",
      dosageForm: "MDI Inhaler", packSize: "120 Doses Canister", unitPrice: 480, stripPrice: 480, packPriceInfo: "120 Puffs Inhaler: ৳ 480.00",
      price: 480, discount: 5, imgKey: "inhaler", isMedicine: true, rx: true,
      indications: "Maintenance treatment of moderate to severe persistent asthma and COPD.",
      pharmacology: "Inhaled corticosteroid (anti-inflammatory) combined with long-acting beta-2 agonist (rapid & sustained bronchodilation).",
      dosageAdmin: "1–2 inhalations twice daily; rinse mouth with water after inhalation.",
      interactions: "Beta-blockers, strong CYP3A4 inhibitors (ketoconazole, ritonavir).",
      contra: "Hypersensitivity to budesonide or formoterol.",
      sideEffect: "Oral thrush (preventable by mouth rinsing), hoarseness, mild tremor.",
      precautions: "Rinse mouth after each dose to prevent oral candidiasis.",
      pregnancy: "Use only if benefits outweigh potential risk.",
    },
    {
      name: "Adovas Herbal Cough Syrup 100ml", generic: "Salbutamol", supplier: "Square Pharmaceuticals PLC.",
      category: "OTC Medicine", subCategory: "Cough & Respiratory Syrup", strength: "Herbal Expectorant", dose: "10 ml 3 times daily",
      dosageForm: "Syrup", packSize: "100 ml Bottle", unitPrice: 85, stripPrice: 85, packPriceInfo: "100 ml Bottle: ৳ 85.00",
      price: 85, discount: 0, imgKey: "syrupBottle", isMedicine: true, rx: false,
      indications: "Dry and productive cough, throat irritation, smoker's cough, and seasonal bronchial congestion.",
      pharmacology: "Vasaka-based soothing expectorant liquefying thick mucus without sedation.",
      dosageAdmin: "Adults: 2 teaspoonfuls (10 ml) 3 times daily. Children: 1 teaspoonful (5 ml) 3 times daily.",
      interactions: "No significant drug interactions reported.",
      contra: "Known allergy to any herbal constituent.",
      sideEffect: "Well tolerated; rare mild GI upset.",
      precautions: "Shake bottle well before use.",
      pregnancy: "Consult doctor before use.",
    },

    // 4 - Prescription Antibiotics & GI
    {
      name: "Zimax 500mg Tablet", generic: "Azithromycin", supplier: "Square Pharmaceuticals PLC.",
      category: "Prescription Medicine", subCategory: "Antibiotics", strength: "500 mg", dose: "1 tablet once daily for 3 days",
      dosageForm: "Tablet", packSize: "6's Pack", unitPrice: 35, stripPrice: 210, packPriceInfo: "6 Tablets Pack: ৳ 210.00",
      price: 210, discount: 5, imgKey: "antibioticPack", isMedicine: true, rx: true,
      indications: "Upper & lower respiratory tract infections, sinusitis, otitis media, skin & soft tissue infections, and typhoid fever.",
      pharmacology: "Macrolide antibiotic inhibiting bacterial protein synthesis by binding the 50S ribosomal subunit.",
      dosageAdmin: "500 mg once daily for 3 consecutive days (or as directed by physician).",
      interactions: "Antacids delay peak levels; monitor warfarin, digoxin, and QT-prolonging drugs.",
      contra: "Hypersensitivity to azithromycin, erythromycin, or any macrolide; history of cholestatic jaundice.",
      sideEffect: "Nausea, abdominal cramping, mild diarrhea.",
      precautions: "Complete the full antibiotic course to prevent resistance.",
      pregnancy: "Category B; use if prescribed.",
    },
    {
      name: "Cef-3 200mg Capsule", generic: "Cefixime Trihydrate", supplier: "Square Pharmaceuticals PLC.",
      category: "Prescription Medicine", subCategory: "Antibiotics", strength: "200 mg", dose: "1 capsule twice daily",
      dosageForm: "Capsule", packSize: "8's Strip", unitPrice: 35, stripPrice: 280, packPriceInfo: "8 Capsules Strip: ৳ 280.00",
      price: 280, discount: 5, imgKey: "antibioticRx", isMedicine: true, rx: true,
      indications: "Typhoid fever, urinary tract infections, acute bronchitis, pharyngitis, tonsillitis, and gonorrhea.",
      pharmacology: "Third-generation oral cephalosporin inhibiting bacterial cell wall synthesis.",
      dosageAdmin: "Adults: 200 mg every 12 hours or 400 mg once daily for 7–14 days.",
      interactions: "May increase prothrombin time with warfarin; carbamazepine levels may rise.",
      contra: "Known allergy to cephalosporins or severe penicillin anaphylaxis.",
      sideEffect: "Loose stools, nausea, mild dyspepsia.",
      precautions: "Adjust dose in severe renal impairment.",
      pregnancy: "Use when clearly indicated by physician.",
    },
    {
      name: "Ciprocin 500mg Tablet", generic: "Ciprofloxacin", supplier: "Square Pharmaceuticals PLC.",
      category: "Prescription Medicine", subCategory: "Antibiotics", strength: "500 mg", dose: "1 tablet twice daily",
      dosageForm: "Tablet", packSize: "10's Strip", unitPrice: 15, stripPrice: 150, packPriceInfo: "3 x 10: ৳ 450.00",
      price: 150, discount: 0, imgKey: "blister1", isMedicine: true, rx: true,
      indications: "Urinary tract infections, acute bacterial diarrhea, typhoid fever, prostatitis, and lower respiratory infections.",
      pharmacology: "Fluoroquinolone antibiotic inhibiting bacterial DNA gyrase and topoisomerase IV.",
      dosageAdmin: "500 mg every 12 hours for 5–14 days depending on severity.",
      interactions: "Multivalent cations (iron, zinc, calcium, antacids) sharply reduce absorption; separate by 2–4 hours. Increases theophylline levels.",
      contra: "Hypersensitivity to quinolones, concurrent tizanidine, pregnancy & lactation.",
      sideEffect: "Nausea, dizziness, tendonitis risk, photosensitivity.",
      precautions: "Maintain adequate hydration; discontinue immediately if tendon pain occurs.",
      pregnancy: "Contraindicated during pregnancy and breastfeeding.",
    },
    {
      name: "Moxaclav 625mg Tablet", generic: "Amoxicillin + Clavulanic Acid", supplier: "Square Pharmaceuticals PLC.",
      category: "Prescription Medicine", subCategory: "Antibiotics", strength: "500 mg + 125 mg", dose: "1 tablet twice daily",
      dosageForm: "Tablet", packSize: "6's Strip", unitPrice: 32, stripPrice: 192, packPriceInfo: "6 Tablets Strip: ৳ 192.00",
      price: 192, discount: 5, imgKey: "blister2", isMedicine: true, rx: true,
      indications: "Bacterial sinusitis, dental abscess, acute otitis media, pneumonia, and skin infections.",
      pharmacology: "Broad-spectrum penicillin combined with beta-lactamase inhibitor Clavulanic Acid.",
      dosageAdmin: "1 tablet every 8–12 hours at the start of a meal to minimize GI upset.",
      interactions: "Allopurinol (increased rash risk), oral anticoagulants, probenecid.",
      contra: "Penicillin hypersensitivity or history of amoxicillin-clavulanate jaundice.",
      sideEffect: "Diarrhea, nausea, skin rash.",
      precautions: "Monitor hepatic function if used beyond 14 days.",
      pregnancy: "Generally considered safe when prescribed.",
    },
    {
      name: "Cefotil 500mg Tablet", generic: "Cefuroxime Axetil", supplier: "Square Pharmaceuticals PLC.",
      category: "Prescription Medicine", subCategory: "Antibiotics", strength: "500 mg", dose: "1 tablet twice daily",
      dosageForm: "Tablet", packSize: "10's Strip", unitPrice: 45, stripPrice: 450, packPriceInfo: "10 Tablets Strip: ৳ 450.00",
      price: 450, discount: 6, imgKey: "blister3", isMedicine: true, rx: true,
      indications: "Community-acquired pneumonia, acute bronchitis, UTI, skin infections, and Lyme disease.",
      pharmacology: "Second-generation cephalosporin active against beta-lactamase producing bacteria.",
      dosageAdmin: "250–500 mg twice daily after food for optimal absorption.",
      interactions: "Antacids/PPIs reduce absorption; probenecid increases serum levels.",
      contra: "Cephalosporin allergy.",
      sideEffect: "Mild diarrhea, nausea, transient elevation of liver enzymes.",
      precautions: "Take immediately after a meal.",
      pregnancy: "Consult physician.",
    },
    {
      name: "Imotil 2mg Capsule", generic: "Loperamide", supplier: "Square Pharmaceuticals PLC.",
      category: "OTC Medicine", subCategory: "Gastric & Acidity", strength: "2 mg", dose: "2 capsules initially, then 1 after each loose stool",
      dosageForm: "Capsule", packSize: "10's Strip", unitPrice: 1.5, stripPrice: 15, packPriceInfo: "10 x 10: ৳ 150.00",
      price: 15, discount: 0, imgKey: "capsules2", isMedicine: true, rx: false,
      indications: "Symptomatic control of acute non-specific diarrhea and chronic inflammatory bowel diarrhea.",
      pharmacology: "Slows intestinal peristalsis and increases fluid and electrolyte reabsorption.",
      dosageAdmin: "Initial 4 mg (2 capsules), then 2 mg after each unformed stool (max 16 mg/day).",
      interactions: "Ritonavir, quinidine, gemfibrozil.",
      contra: "Bloody diarrhea, high fever, acute ulcerative colitis, children <2 years.",
      sideEffect: "Abdominal cramps, constipation, dizziness.",
      precautions: "Always pair with Oral Rehydration Salts (ORS) to prevent dehydration.",
      pregnancy: "Avoid unless prescribed.",
    },

    // 5 - Heart & Blood Pressure (Prescription)
    {
      name: "Amdocal 5mg Tablet", generic: "Amlodipine", supplier: "Beximco Pharmaceuticals PLC.",
      category: "Prescription Medicine", subCategory: "Heart & Blood Pressure", strength: "5 mg", dose: "1 tablet once daily",
      dosageForm: "Tablet", packSize: "10's Strip", unitPrice: 5.0, stripPrice: 50, packPriceInfo: "10 x 10: ৳ 500.00",
      price: 50, discount: 5, imgKey: "tabletsWhite", isMedicine: true, rx: true,
      indications: "Essential hypertension, chronic stable angina, and vasospastic (Prinzmetal) angina.",
      pharmacology: "Dihydropyridine calcium channel blocker dilating peripheral and coronary arteries.",
      dosageAdmin: "5 mg once daily; may increase to 10 mg once daily as directed.",
      interactions: "Simvastatin (>20 mg), CYP3A4 inhibitors, sildenafil (additive BP drop).",
      contra: "Severe hypotension, cardiogenic shock, severe aortic stenosis.",
      sideEffect: "Ankle edema, flushing, mild palpitations, headache.",
      precautions: "Start with lower dose in elderly or hepatic impairment.",
      pregnancy: "Use only when clearly indicated by cardiologist.",
    },
    {
      name: "Angilock 50mg Tablet", generic: "Losartan Potassium", supplier: "Incepta Pharmaceuticals Ltd.",
      category: "Prescription Medicine", subCategory: "Heart & Blood Pressure", strength: "50 mg", dose: "1 tablet once daily",
      dosageForm: "Tablet", packSize: "10's Strip", unitPrice: 8.0, stripPrice: 80, packPriceInfo: "5 x 10: ৳ 400.00",
      price: 80, discount: 5, imgKey: "blister1", isMedicine: true, rx: true,
      indications: "Hypertension, diabetic nephropathy in Type 2 diabetes, and stroke risk reduction.",
      pharmacology: "Angiotensin II receptor blocker (ARB) selectively blocking AT1 vasoconstriction and aldosterone secretion.",
      dosageAdmin: "50 mg once daily (range 25–100 mg daily).",
      interactions: "Potassium supplements/sparing diuretics (hyperkalemia), NSAIDs, lithium.",
      contra: "Pregnancy (2nd & 3rd trimesters), bilateral renal artery stenosis.",
      sideEffect: "Dizziness, mild hyperkalemia, fatigue.",
      precautions: "Monitor serum potassium and renal function periodically.",
      pregnancy: "Contraindicated in pregnancy.",
    },
    {
      name: "Atova 10mg Tablet", generic: "Atorvastatin", supplier: "Beximco Pharmaceuticals PLC.",
      category: "Prescription Medicine", subCategory: "Heart & Blood Pressure", strength: "10 mg", dose: "1 tablet once daily at night",
      dosageForm: "Tablet", packSize: "10's Strip", unitPrice: 12.0, stripPrice: 120, packPriceInfo: "3 x 10: ৳ 360.00",
      price: 120, discount: 5, imgKey: "blister4", isMedicine: true, rx: true,
      indications: "Hypercholesterolemia, mixed dyslipidemia, and cardiovascular event prevention.",
      pharmacology: "HMG-CoA reductase inhibitor lowering LDL cholesterol and triglycerides while modestly raising HDL.",
      dosageAdmin: "10–20 mg once daily, typically in the evening.",
      interactions: "Clarithromycin, itraconazole, gemfibrozil, large amounts of grapefruit juice.",
      contra: "Active liver disease, unexplained elevated transaminases, pregnancy and lactation.",
      sideEffect: "Myalgia, mild GI symptoms, headache.",
      precautions: "Report unexplained muscle pain or weakness promptly.",
      pregnancy: "Contraindicated in pregnancy and breastfeeding.",
    },
    {
      name: "Clopid 75mg Tablet", generic: "Clopidogrel", supplier: "Drug / Square / Beximco Standard",
      category: "Prescription Medicine", subCategory: "Heart & Blood Pressure", strength: "75 mg", dose: "1 tablet once daily",
      dosageForm: "Tablet", packSize: "10's Strip", unitPrice: 12.0, stripPrice: 120, packPriceInfo: "5 x 10: ৳ 600.00",
      price: 120, discount: 0, imgKey: "blister2", isMedicine: true, rx: true,
      indications: "Prevention of atherothrombotic events in recent myocardial infarction, ischemic stroke, and acute coronary syndrome.",
      pharmacology: "Irreversibly inhibits P2Y12 ADP platelet receptors to prevent platelet aggregation.",
      dosageAdmin: "75 mg once daily with or without food.",
      interactions: "Omeprazole/esomeprazole (prefer pantoprazole), NSAIDs, warfarin, aspirin.",
      contra: "Active pathological bleeding (peptic ulcer, intracranial hemorrhage).",
      sideEffect: "Easy bruising, mild nosebleed, dyspepsia.",
      precautions: "Inform surgeon/dentist 5–7 days prior to elective procedures.",
      pregnancy: "Use only if clearly necessary.",
    },
    {
      name: "Bisocor 2.5mg Tablet", generic: "Bisoprolol Fumarate", supplier: "Incepta Pharmaceuticals Ltd.",
      category: "Prescription Medicine", subCategory: "Heart & Blood Pressure", strength: "2.5 mg", dose: "1 tablet once daily in morning",
      dosageForm: "Tablet", packSize: "10's Strip", unitPrice: 6.0, stripPrice: 60, packPriceInfo: "5 x 10: ৳ 300.00",
      price: 60, discount: 5, imgKey: "tabletsWhite", isMedicine: true, rx: true,
      indications: "Hypertension, chronic stable heart failure, and coronary heart disease (angina).",
      pharmacology: "Cardioselective beta-1 adrenergic blocker reducing heart rate and myocardial oxygen demand.",
      dosageAdmin: "2.5–5 mg once daily in the morning.",
      interactions: "Verapamil, diltiazem, clonidine, insulin.",
      contra: "Decompensated heart failure, cardiogenic shock, severe bradycardia, AV block.",
      sideEffect: "Cold extremities, bradycardia, mild fatigue.",
      precautions: "Do not stop abruptly in ischemic heart disease; taper gradually.",
      pregnancy: "Consult cardiologist.",
    },

    // 6 - Ophthalmic / Eye Drops
    {
      name: "Alacot Eye Drops 5ml", generic: "Olopatadine Hydrochloride", supplier: "Aristopharma Ltd.",
      category: "Prescription Medicine", subCategory: "Eye & Ear Drops", strength: "0.1%", dose: "1 drop twice daily",
      dosageForm: "Ophthalmic Solution", packSize: "5 ml Dropper Bottle", unitPrice: 110, stripPrice: 110, packPriceInfo: "5 ml Sterile Dropper: ৳ 110.00",
      price: 110, discount: 0, imgKey: "eyeDrops", isMedicine: true, rx: true,
      indications: "Allergic conjunctivitis, ocular itching, redness, and watery eyes.",
      pharmacology: "Dual-acting mast cell stabilizer and selective H1 antihistamine.",
      dosageAdmin: "Instill 1 drop into affected eye(s) twice daily (every 6–8 hours).",
      interactions: "Wait 5 minutes between different eye drops; remove contact lenses prior to instillation.",
      contra: "Hypersensitivity to olopatadine or benzalkonium chloride.",
      sideEffect: "Transient mild ocular stinging or blurred vision.",
      precautions: "Do not touch dropper tip to eye or fingers. Discard 30 days after opening.",
      pregnancy: "Use only if advised by ophthalmologist.",
    },

    // 7 - Diabetic Care
    {
      name: "Comet 500mg Tablet", generic: "Metformin Hydrochloride", supplier: "Square Pharmaceuticals PLC.",
      category: "Diabetic Care", subCategory: "Diabetes Medicines", strength: "500 mg", dose: "1 tablet twice daily with meals",
      dosageForm: "Tablet", packSize: "10's Strip", unitPrice: 4.0, stripPrice: 40, packPriceInfo: "10 x 10: ৳ 400.00",
      price: 40, discount: 5, imgKey: "tabletsBottle", isMedicine: true, rx: true,
      indications: "First-line management of Type 2 diabetes mellitus, insulin resistance, and PCOS.",
      pharmacology: "Biguanide reducing hepatic glucose production and improving peripheral insulin sensitivity.",
      dosageAdmin: "500 mg 1–2 times daily with or immediately after meals.",
      interactions: "Iodinated contrast media (hold 48h), cimetidine, excessive alcohol.",
      contra: "Severe renal impairment (eGFR <30), metabolic acidosis, acute heart failure.",
      sideEffect: "Mild nausea, metallic taste, diarrhea (minimized when taken with food).",
      precautions: "Monitor renal function and vitamin B12 annually.",
      pregnancy: "Use under endocrinologist supervision.",
    },
    {
      name: "Comet XR 500mg Tablet", generic: "Metformin Hydrochloride", supplier: "Square Pharmaceuticals PLC.",
      category: "Diabetic Care", subCategory: "Diabetes Medicines", strength: "500 mg XR", dose: "1-2 tablets once daily with evening meal",
      dosageForm: "Extended Release Tablet", packSize: "10's Strip", unitPrice: 6.0, stripPrice: 60, packPriceInfo: "5 x 10: ৳ 300.00",
      price: 60, discount: 5, imgKey: "blister1", isMedicine: true, rx: true,
      indications: "Type 2 diabetes mellitus with improved GI tolerability.",
      pharmacology: "Extended-release matrix delivering gradual metformin release over 24 hours.",
      dosageAdmin: "1 tablet once daily with dinner; swallow whole.",
      interactions: "Alcohol, contrast dyes, carbonic anhydrase inhibitors.",
      contra: "eGFR <30 mL/min, ketoacidosis.",
      sideEffect: "Significantly fewer GI side effects than immediate-release.",
      precautions: "Do not crush or chew.",
      pregnancy: "Consult physician.",
    },
    {
      name: "Secrin 2mg Tablet", generic: "Glimepiride", supplier: "Healthcare Pharmaceuticals Ltd.",
      category: "Diabetic Care", subCategory: "Diabetes Medicines", strength: "2 mg", dose: "1 tablet once daily before breakfast",
      dosageForm: "Tablet", packSize: "10's Strip", unitPrice: 7.0, stripPrice: 70, packPriceInfo: "5 x 10: ৳ 350.00",
      price: 70, discount: 5, imgKey: "tabletsWhite", isMedicine: true, rx: true,
      indications: "Non-insulin-dependent Type 2 diabetes mellitus inadequately controlled by diet and exercise.",
      pharmacology: "Third-generation sulfonylurea stimulating pancreatic beta-cell insulin release.",
      dosageAdmin: "1–4 mg once daily just before breakfast or first main meal.",
      interactions: "NSAIDs, sulfonamides, warfarin, and alcohol may potentiate hypoglycemia.",
      contra: "Type 1 diabetes, diabetic ketoacidosis, severe renal/hepatic impairment.",
      sideEffect: "Hypoglycemia, dizziness, mild weight gain.",
      precautions: "Never skip meals after taking glimepiride.",
      pregnancy: "Switch to insulin under medical advice during pregnancy.",
    },
    {
      name: "Janumet / Sitamet 50/500mg Tablet", generic: "Sitagliptin + Metformin", supplier: "Incepta Pharmaceuticals Ltd.",
      category: "Diabetic Care", subCategory: "Diabetes Medicines", strength: "50 mg + 500 mg", dose: "1 tablet twice daily with meals",
      dosageForm: "Tablet", packSize: "10's Strip", unitPrice: 22.0, stripPrice: 220, packPriceInfo: "3 x 10: ৳ 660.00",
      price: 220, discount: 8, imgKey: "blister3", isMedicine: true, rx: true,
      indications: "Adjunct to diet and exercise to improve glycemic control in Type 2 diabetes.",
      pharmacology: "DPP-4 inhibitor Sitagliptin combined with Metformin targeting incretin hormones and insulin sensitivity.",
      dosageAdmin: "1 tablet twice daily with meals.",
      interactions: "Iodinated contrast media, digoxin, furosemide.",
      contra: "Renal impairment (eGFR <30), metabolic acidosis, history of pancreatitis.",
      sideEffect: "Nasopharyngitis, mild GI upset, headache.",
      precautions: "Discontinue if severe persistent abdominal pain occurs.",
      pregnancy: "Consult specialist.",
    },
    {
      name: "Accu-Chek Active Blood Glucose Meter", generic: "Medical Diagnostic Equipment", supplier: "Omron & Roche Diagnostics",
      category: "Diabetic Care", subCategory: "Glucometers & Strips", strength: "Digital Meter + Lancing Device", dose: "Prick side of fingertip cleanly",
      dosageForm: "Diagnostic Device", packSize: "1 Full Kit", unitPrice: 1450, stripPrice: 1450, packPriceInfo: "Complete Kit + 10 Strips: ৳ 1450.00",
      price: 1450, discount: 10, imgKey: "glucometer", isMedicine: false, rx: false,
      indications: "Fast, accurate capillary blood glucose monitoring at home or clinic (results in 5 seconds).",
      pharmacology: "Photometric reflectance measurement calibrated to plasma glucose values.",
      dosageAdmin: "Insert strip, apply tiny drop of blood, read result in 5 seconds. Stores up to 500 readings.",
      interactions: "Ensure hands are washed and dry before testing.",
      contra: "For in-vitro diagnostic use only.",
      sideEffect: "None.",
      precautions: "Store test strips tightly capped in cool dry place.",
      pregnancy: "Safe for gestational diabetes monitoring.",
    },
    {
      name: "Accu-Chek Active Test Strips (50s)", generic: "Medical Diagnostic Equipment", supplier: "Omron & Roche Diagnostics",
      category: "Diabetic Care", subCategory: "Glucometers & Strips", strength: "50 Strips Vial", dose: "Single-use strip per test",
      dosageForm: "Test Strips", packSize: "50's Vial", unitPrice: 23, stripPrice: 1150, packPriceInfo: "50 Strips Box: ৳ 1150.00",
      price: 1150, discount: 5, imgKey: "insulinPen", isMedicine: false, rx: false,
      indications: "Replacement blood glucose test strips compatible with Accu-Chek Active glucometers.",
      pharmacology: "Glucose dehydrogenase enzymatic reaction strip.",
      dosageAdmin: "Use within expiry date printed on vial.",
      interactions: "Avoid moisture exposure.",
      contra: "Single use only.",
      sideEffect: "None.",
      precautions: "Close cap immediately after removing a strip.",
      pregnancy: "Safe.",
    },

    // 8 - Vitamins & Supplements
    {
      name: "Ceevit 250mg Chewable Tablet", generic: "Vitamin C (Ascorbic Acid)", supplier: "Square Pharmaceuticals PLC.",
      category: "Vitamins & Supplements", subCategory: "Multivitamins & Minerals", strength: "250 mg", dose: "1-2 tablets daily",
      dosageForm: "Chewable Tablet", packSize: "10's Strip", unitPrice: 1.9, stripPrice: 19, packPriceInfo: "25 x 10: ৳ 475.00",
      price: 19, discount: 0, imgKey: "vitC", isMedicine: true, rx: false,
      indications: "Vitamin C deficiency, scurvy, immune support, wound healing, colds, and gum bleeding.",
      pharmacology: "Essential water-soluble antioxidant supporting collagen synthesis and iron absorption.",
      dosageAdmin: "Chew 1–2 tablets daily (or up to 1000 mg daily in deficiency).",
      interactions: "Increases non-heme iron absorption; high doses may affect urine glucose tests.",
      contra: "History of oxalate kidney stones at excessive doses.",
      sideEffect: "Mild heartburn or loose stools at very high doses.",
      precautions: "Do not exceed 2000 mg daily without medical supervision.",
      pregnancy: "Safe at recommended daily allowance.",
    },
    {
      name: "D-Rise 20000 IU Capsule", generic: "Vitamin D3 (Cholecalciferol)", supplier: "Beximco Pharmaceuticals PLC.",
      category: "Vitamins & Supplements", subCategory: "Calcium & Vitamin D", strength: "20,000 IU", dose: "1 capsule weekly with main meal",
      dosageForm: "Softgel Capsule", packSize: "10's Strip", unitPrice: 20, stripPrice: 200, packPriceInfo: "10 Capsules Box: ৳ 200.00",
      price: 200, discount: 8, imgKey: "capsules3", isMedicine: true, rx: false,
      indications: "Treatment and prevention of Vitamin D deficiency, osteomalacia, rickets, and osteoporosis support.",
      pharmacology: "Cholecalciferol converted to calcitriol enhancing intestinal calcium and phosphate absorption.",
      dosageAdmin: "1 capsule (20,000 IU) once weekly for 8–12 weeks or as directed by doctor.",
      interactions: "Thiazide diuretics (hypercalcemia risk), corticosteroids, orlistat.",
      contra: "Hypercalcemia, hypervitaminosis D, severe renal calcification.",
      sideEffect: "Rare nausea or constipation if overdosed.",
      precautions: "Take with a meal containing healthy fats for best absorption.",
      pregnancy: "Safe when deficiency is confirmed by doctor.",
    },
    {
      name: "Coralcal-D Tablet", generic: "Calcium + Vitamin D3", supplier: "Radiant / Square / Healthcare Standard",
      category: "Vitamins & Supplements", subCategory: "Calcium & Vitamin D", strength: "500 mg + 200 IU", dose: "1 tablet 1-2 times daily",
      dosageForm: "Tablet", packSize: "30's Bottle", unitPrice: 12, stripPrice: 360, packPriceInfo: "30 Tablets Bottle: ৳ 360.00",
      price: 360, discount: 10, imgKey: "vitB", isMedicine: true, rx: false,
      indications: "Osteoporosis, osteopenia, bone fracture healing, pregnancy & lactation calcium supplementation.",
      pharmacology: "Natural coral calcium carbonate paired with Vitamin D3 for superior bone mineralization.",
      dosageAdmin: "1 tablet twice daily after meals with plenty of water.",
      interactions: "Separate by 2–4 hours from iron, levothyroxine, and tetracyclines/fluoroquinolones.",
      contra: "Hypercalcemia, renal calculi, severe hypercalciuria.",
      sideEffect: "Mild constipation or bloating.",
      precautions: "Maintain good fluid intake.",
      pregnancy: "Widely recommended during pregnancy and lactation.",
    },
    {
      name: "Xinc 20mg Dispersible Tablet", generic: "Zinc Sulfate Monohydrate", supplier: "Eskayef Pharmaceuticals Ltd.",
      category: "Vitamins & Supplements", subCategory: "Multivitamins & Minerals", strength: "20 mg", dose: "1 tablet daily for 10-14 days",
      dosageForm: "Dispersible Tablet", packSize: "10's Strip", unitPrice: 3.0, stripPrice: 30, packPriceInfo: "10 x 10: ৳ 300.00",
      price: 30, discount: 0, imgKey: "tabletsWhite", isMedicine: true, rx: false,
      indications: "Adjunct therapy in acute diarrhea, zinc deficiency, growth retardation, and immunity support.",
      pharmacology: "Essential trace mineral cofactor for over 300 enzymes regulating mucosal repair and immunity.",
      dosageAdmin: "Dissolve in a teaspoon of water/milk: 20 mg once daily for 10–14 days during diarrhea.",
      interactions: "Separate from ciprofloxacin, tetracyclines, and iron supplements by 2 hours.",
      contra: "Hypersensitivity to zinc salts.",
      sideEffect: "Mild metallic taste or nausea on empty stomach.",
      precautions: "Take after food to prevent stomach irritation.",
      pregnancy: "Safe in recommended nutritional doses.",
    },
    {
      name: "Filwel Gold A-Z Multivitamin Tablet", generic: "Multivitamin & Multimineral", supplier: "Square Pharmaceuticals PLC.",
      category: "Vitamins & Supplements", subCategory: "Multivitamins & Minerals", strength: "32 Essential Vitamins & Minerals", dose: "1 tablet daily after breakfast",
      dosageForm: "Tablet", packSize: "30's Bottle", unitPrice: 12, stripPrice: 360, packPriceInfo: "30 Tablets Jar: ৳ 360.00",
      price: 360, discount: 10, imgKey: "vitB", isMedicine: true, rx: false,
      indications: "General debility, fatigue, nutritional gaps, convalescence, and daily cellular antioxidant protection.",
      pharmacology: "Balanced A–Z micronutrients supporting energy metabolism, immunity, and bone health.",
      dosageAdmin: "Adults: 1 tablet once daily after main meal.",
      interactions: "Avoid doubling with other high-dose Vitamin A/D or iron supplements.",
      contra: "Hypersensitivity to any ingredient.",
      sideEffect: "Harmless dark urine or mild GI fullness.",
      precautions: "Keep bottle tightly closed in dry place.",
      pregnancy: "Check with obstetrician due to Vitamin A content.",
    },
    {
      name: "Neuro-B (Vitamin B1+B6+B12) Tablet", generic: "Multivitamin & Multimineral", supplier: "Square Pharmaceuticals PLC.",
      category: "Vitamins & Supplements", subCategory: "Multivitamins & Minerals", strength: "100mg + 200mg + 200mcg", dose: "1 tablet 1-3 times daily",
      dosageForm: "Tablet", packSize: "10's Strip", unitPrice: 8.0, stripPrice: 80, packPriceInfo: "5 x 10: ৳ 400.00",
      price: 80, discount: 5, imgKey: "blister3", isMedicine: true, rx: false,
      indications: "Diabetic neuropathy, sciatica, neuritis, neuralgia, tingling and numbness in hands and feet.",
      pharmacology: "Neurotropic B-vitamins supporting nerve myelin sheath synthesis and axonal metabolism.",
      dosageAdmin: "1 tablet 1 to 3 times daily after meals.",
      interactions: "Pyridoxine may reduce effectiveness of levodopa given without carbidopa.",
      contra: "Hypersensitivity to B-vitamins or cobalt.",
      sideEffect: "Very rare mild sweating or rash.",
      precautions: "Swallow whole with water.",
      pregnancy: "Safe under physician guidance.",
    },
    {
      name: "Prenatal Folic + Iron + DHA Caplet", generic: "Multivitamin & Multimineral", supplier: "Incepta Pharmaceuticals Ltd.",
      category: "Baby & Mother Care", subCategory: "Maternal Nutrition", strength: "Folic Acid 400mcg + Iron + Calcium", dose: "1 caplet once daily",
      dosageForm: "Tablet", packSize: "30's Bottle", unitPrice: 14, stripPrice: 420, packPriceInfo: "30 Caplets Pack: ৳ 420.00",
      price: 420, discount: 8, imgKey: "vitPrenatal", isMedicine: true, rx: false,
      indications: "Preconception, pregnancy, and lactation nutritional supplementation to prevent neural tube defects and anemia.",
      pharmacology: "Provides bioavailable elemental iron, folic acid, and vital maternal micronutrients.",
      dosageAdmin: "1 caplet daily after lunch.",
      interactions: "Avoid taking right with tea, coffee, or high-dose calcium.",
      contra: "Hemochromatosis or iron overload disorders.",
      sideEffect: "Mild dark stool (harmless due to iron).",
      precautions: "Store out of children's reach.",
      pregnancy: "Specifically formulated for pregnancy and lactation.",
    },

    // 9 - Baby & Mother Care
    {
      name: "Orsaline-N (Oral Rehydration Salts)", generic: "Oral Rehydration Salts (ORS)", supplier: "SMC / Square Standard",
      category: "Baby & Mother Care", subCategory: "Pediatric Care & ORS", strength: "WHO Low-Osmolarity Formula", dose: "Dissolve 1 sachet in 500 ml clean water",
      dosageForm: "Oral Powder Sachet", packSize: "10's Pack", unitPrice: 6.0, stripPrice: 60, packPriceInfo: "20 Sachets Box: ৳ 120.00",
      price: 60, discount: 0, imgKey: "vitC", isMedicine: true, rx: false,
      indications: "Prevention and rapid correction of dehydration due to acute diarrhea, vomiting, heat exhaustion, and cholera.",
      pharmacology: "Sodium-glucose co-transport across intestinal mucosa restores water and electrolyte balance.",
      dosageAdmin: "Dissolve entire sachet completely in 500 ml cool boiled/drinking water; sip frequently. Discard unused solution after 6 hours (24h refrigerated).",
      interactions: "None.",
      contra: "Severe paralytic ileus or persistent intractable vomiting requiring IV fluids.",
      sideEffect: "None when diluted correctly.",
      precautions: "Never boil the solution after mixing.",
      pregnancy: "Completely safe for infants, children, adults, and pregnancy.",
    },
    {
      name: "Napa Pediatric Syrup 60ml", generic: "Paracetamol", supplier: "Beximco Pharmaceuticals PLC.",
      category: "Baby & Mother Care", subCategory: "Pediatric Care & ORS", strength: "120 mg/5 ml", dose: "As per child body weight every 4-6h",
      dosageForm: "Oral Suspension", packSize: "60 ml Bottle", unitPrice: 35, stripPrice: 35, packPriceInfo: "60 ml Bottle + Spoon: ৳ 35.00",
      price: 35, discount: 0, imgKey: "syrupBottle", isMedicine: true, rx: false,
      indications: "Childhood fever, post-immunization pyrexia, teething discomfort, and pediatric pain.",
      pharmacology: "Gentle pediatric antipyretic and analgesic syrup.",
      dosageAdmin: "3–12 months: 2.5–5 ml; 1–5 years: 5–10 ml; 6–12 years: 10–20 ml every 4–6 hours (max 4 doses/24h).",
      interactions: "Avoid other paracetamol-containing pediatric syrups.",
      contra: "Severe pediatric hepatic disorder.",
      sideEffect: "Generally very well tolerated.",
      precautions: "Shake bottle well before measuring with calibrated spoon.",
      pregnancy: "Pediatric formulation.",
    },
    {
      name: "Napa Pediatric Drops 15ml", generic: "Paracetamol", supplier: "Beximco Pharmaceuticals PLC.",
      category: "Baby & Mother Care", subCategory: "Pediatric Care & ORS", strength: "80 mg/ml", dose: "0.5-1.5 ml every 6 hours",
      dosageForm: "Oral Drops", packSize: "15 ml Dropper Bottle", unitPrice: 25, stripPrice: 25, packPriceInfo: "15 ml Glass Dropper: ৳ 25.00",
      price: 25, discount: 0, imgKey: "eyeDrops", isMedicine: true, rx: false,
      indications: "Fever and post-vaccination soreness in newborns and infants up to 2 years.",
      pharmacology: "Concentrated infant paracetamol suspension.",
      dosageAdmin: "10–15 mg/kg per dose every 4–6 hours using included calibrated dropper.",
      interactions: "None significant at recommended doses.",
      contra: "Hypersensitivity to paracetamol.",
      sideEffect: "Rare mild rash.",
      precautions: "Measure accurately with provided dropper only.",
      pregnancy: "Infant use.",
    },
    {
      name: "Baby ORS (Zinc + Rice Saline)", generic: "Oral Rehydration Salts (ORS)", supplier: "Renata PLC.",
      category: "Baby & Mother Care", subCategory: "Pediatric Care & ORS", strength: "Low-Osmolarity Pediatric", dose: "Dissolve in 250 ml clean water",
      dosageForm: "Powder Sachet", packSize: "10's Box", unitPrice: 8, stripPrice: 80, packPriceInfo: "10 Sachets Box: ৳ 80.00",
      price: 80, discount: 5, imgKey: "vitPrenatal", isMedicine: true, rx: false,
      indications: "Infant and toddler rehydration during loose motion and heat dehydration.",
      pharmacology: "Gentle electrolyte replacement tailored for pediatric gut.",
      dosageAdmin: "Mix 1 sachet in 250 ml boiled cooled water.",
      interactions: "None.",
      contra: "Intestinal obstruction.",
      sideEffect: "None.",
      precautions: "Give slowly by spoon every 2–3 minutes if vomiting occurs.",
      pregnancy: "Safe for all ages.",
    },

    // 10 - Medical Devices
    {
      name: "Omron HEM-7120 Automatic BP Monitor", generic: "Medical Diagnostic Equipment", supplier: "Omron & Roche Diagnostics",
      category: "Medical Devices", subCategory: "BP Monitors & Stethoscopes", strength: "Intellisense Technology", dose: "Wrap cuff 1-2 cm above elbow crease",
      dosageForm: "Digital Device", packSize: "1 Unit + Cuff + Batteries", unitPrice: 3250, stripPrice: 3250, packPriceInfo: "Complete Box Unit: ৳ 3250.00",
      price: 3250, discount: 10, imgKey: "bpMonitor", isMedicine: false, rx: false,
      indications: "Clinical-grade automatic upper-arm systolic/diastolic blood pressure and pulse monitoring.",
      pharmacology: "Oscillometric Intellisense technology detects irregular heartbeat and cuff wrapping accuracy.",
      dosageAdmin: "Rest 5 minutes seated calmly, keep arm at heart level, press START.",
      interactions: "Avoid caffeine or smoking 30 minutes prior to measurement.",
      contra: "Do not use cuff over injured arm or AV fistula.",
      sideEffect: "None.",
      precautions: "Remove batteries if stored unused for >3 months.",
      pregnancy: "Safe for home blood pressure monitoring during pregnancy.",
    },
    {
      name: "Omron HEM-7156 Advanced BP Monitor", generic: "Medical Diagnostic Equipment", supplier: "Omron & Roche Diagnostics",
      category: "Medical Devices", subCategory: "BP Monitors & Stethoscopes", strength: "360° IntelliWrap Cuff (60 Memory)", dose: "Sit upright & press START",
      dosageForm: "Digital Device", packSize: "1 Unit + Hard Case", unitPrice: 4850, stripPrice: 4850, packPriceInfo: "Full Retail Box: ৳ 4850.00",
      price: 4850, discount: 8, imgKey: "bpAuto", isMedicine: false, rx: false,
      indications: "High-precision blood pressure tracking with 360-degree IntelliWrap cuff preventing misplacement errors.",
      pharmacology: "Oscillometric detection with 60-reading memory and hypertension indicator.",
      dosageAdmin: "Wrap IntelliWrap cuff snugly around upper arm and press START.",
      interactions: "None.",
      contra: "Not for neonatal use.",
      sideEffect: "None.",
      precautions: "Calibrate annually if used in busy clinic.",
      pregnancy: "Clinically validated for pre-eclampsia monitoring.",
    },
    {
      name: "Clinical Dual-Head Cardiology Stethoscope", generic: "Medical Diagnostic Equipment", supplier: "Omron & Roche Diagnostics",
      category: "Medical Devices", subCategory: "BP Monitors & Stethoscopes", strength: "Stainless Steel Chestpiece", dose: "Acoustic auscultation",
      dosageForm: "Medical Instrument", packSize: "1 Box + Extra Eartips", unitPrice: 1250, stripPrice: 1250, packPriceInfo: "1 Box Unit: ৳ 1250.00",
      price: 1250, discount: 5, imgKey: "stethoscope", isMedicine: false, rx: false,
      indications: "Clear acoustic auscultation of heart, lung, and Korotkoff blood pressure sounds for doctors & medical students.",
      pharmacology: "Dual-frequency diaphragm and open bell chestpiece with latex-free acoustic tubing.",
      dosageAdmin: "Clean diaphragm with 70% alcohol wipe between patients.",
      interactions: "None.",
      contra: "None.",
      sideEffect: "None.",
      precautions: "Keep away from extreme heat or sharp objects.",
      pregnancy: "Safe non-invasive diagnostic tool.",
    },
    {
      name: "Fingertip LED Pulse Oximeter (SpO2)", generic: "Medical Diagnostic Equipment", supplier: "Omron & Roche Diagnostics",
      category: "Medical Devices", subCategory: "Thermometers & Oximeters", strength: "SpO2 + Pulse Rate + PI%", dose: "Clip gently onto index finger",
      dosageForm: "Diagnostic Device", packSize: "1 Unit + Lanyard", unitPrice: 950, stripPrice: 950, packPriceInfo: "1 Box Unit: ৳ 950.00",
      price: 950, discount: 10, imgKey: "oximeter", isMedicine: false, rx: false,
      indications: "Non-invasive monitoring of arterial blood oxygen saturation (SpO2) and pulse rate at home.",
      pharmacology: "Dual-wavelength red & infrared optical sensor measures oxygenated hemoglobin percentage.",
      dosageAdmin: "Insert dry, warm finger fully into sensor chamber and hold still for 8 seconds.",
      interactions: "Dark nail polish or cold hands may cause inaccurate readings.",
      contra: "Not for continuous ICU alarm monitoring.",
      sideEffect: "None.",
      precautions: "Clean silicone pad with alcohol swab after use.",
      pregnancy: "Safe.",
    },
    {
      name: "Flexible Tip Digital Clinical Thermometer", generic: "Medical Diagnostic Equipment", supplier: "Omron & Roche Diagnostics",
      category: "Medical Devices", subCategory: "Thermometers & Oximeters", strength: "10-Second Fast Read (°C/°F)", dose: "Oral, axillary, or rectal measurement",
      dosageForm: "Digital Thermometer", packSize: "1 Unit + Storage Case", unitPrice: 280, stripPrice: 280, packPriceInfo: "1 Unit Case: ৳ 280.00",
      price: 280, discount: 0, imgKey: "thermometer", isMedicine: false, rx: false,
      indications: "Fast, mercury-free body temperature reading with fever alarm beep and last-reading memory.",
      pharmacology: "High-accuracy thermistor probe.",
      dosageAdmin: "Press power, place probe tip under tongue or armpit until beep sounds.",
      interactions: "Wait 15 minutes after hot/cold drinks before oral reading.",
      contra: "None.",
      sideEffect: "None.",
      precautions: "Waterproof tip; sanitize before and after each use.",
      pregnancy: "Safe for newborns, children, and adults.",
    },
    {
      name: "Non-Contact Infrared Forehead Thermometer", generic: "Medical Diagnostic Equipment", supplier: "Omron & Roche Diagnostics",
      category: "Medical Devices", subCategory: "Thermometers & Oximeters", strength: "1-Second Touchless IR", dose: "Hold 2-5 cm from forehead center",
      dosageForm: "Infrared Thermometer", packSize: "1 Unit", unitPrice: 1350, stripPrice: 1350, packPriceInfo: "1 Unit Box: ৳ 1350.00",
      price: 1350, discount: 8, imgKey: "thermometer2", isMedicine: false, rx: false,
      indications: "Hygienic 1-second contactless fever screening for infants, families, clinics, and pharmacies.",
      pharmacology: "Precision infrared thermal sensor with color-coded fever backlight.",
      dosageAdmin: "Point probe 2–5 cm from clean dry forehead and press trigger.",
      interactions: "Allow 15 minutes acclimatization when moving between extreme indoor/outdoor temperatures.",
      contra: "Do not shine into eyes if alignment LED is present.",
      sideEffect: "None.",
      precautions: "Keep sensor lens clean and dry.",
      pregnancy: "Safe.",
    },
    {
      name: "Compressor Aerosol Nebulizer Machine", generic: "Medical Diagnostic Equipment", supplier: "Omron & Roche Diagnostics",
      category: "Medical Devices", subCategory: "Nebulizers & Steam", strength: "Adult & Child Masks Included", dose: "10-15 min inhalation per session",
      dosageForm: "Medical Device", packSize: "1 Complete Kit", unitPrice: 2450, stripPrice: 2450, packPriceInfo: "Compressor + Masks + Tubing: ৳ 2450.00",
      price: 2450, discount: 10, imgKey: "nebulizer", isMedicine: false, rx: false,
      indications: "Effective aerosolized delivery of bronchodilators and saline for asthma, COPD, and pediatric wheezing.",
      pharmacology: "Converts liquid respiratory medication into fine 3-micron breathable mist.",
      dosageAdmin: "Pour prescribed solution into nebulizer cup, attach mask/mouthpiece, breathe calmly for 10–15 mins.",
      interactions: "Use only sterile nebulizer solutions prescribed by physician.",
      contra: "Never pour tap water or essential oils into medication cup.",
      sideEffect: "None from device.",
      precautions: "Wash & air-dry medication cup and mask after every session.",
      pregnancy: "Device safe; consult doctor on nebulized medicines.",
    },

    // 11 - Personal & Skin Care
    {
      name: "Fungidal HC Cream 15gm", generic: "Miconazole + Hydrocortisone", supplier: "Square Pharmaceuticals PLC.",
      category: "Personal & Skin Care", subCategory: "Antifungal & Topical Creams", strength: "2% + 1%", dose: "Apply thinly twice daily",
      dosageForm: "Topical Cream", packSize: "15 gm Tube", unitPrice: 55, stripPrice: 55, packPriceInfo: "15 gm Laminated Tube: ৳ 55.00",
      price: 55, discount: 5, imgKey: "cream", isMedicine: true, rx: false,
      indications: "Inflamed fungal skin infections such as ringworm, athlete's foot, jock itch, and intertrigo.",
      pharmacology: "Broad-spectrum antifungal Miconazole combined with mild corticosteroid Hydrocortisone for rapid itch & redness relief.",
      dosageAdmin: "Apply sparingly to affected skin twice daily for up to 7 days until inflammation subsides.",
      interactions: "Avoid occlusive dressings over large areas.",
      contra: "Viral skin lesions (herpes, chickenpox), tuberculous skin lesions, acne rosacea.",
      sideEffect: "Rare local burning or skin thinning with prolonged overuse.",
      precautions: "Do not use on face or open wounds for >7 days continuously.",
      pregnancy: "Use sparingly under medical advice.",
    },
    {
      name: "Bactroban / Mupiderm Ointment 10gm", generic: "Mupirocin", supplier: "Eskayef Pharmaceuticals Ltd.",
      category: "Personal & Skin Care", subCategory: "Antifungal & Topical Creams", strength: "2% w/w", dose: "Apply 3 times daily for 5-10 days",
      dosageForm: "Topical Ointment", packSize: "10 gm Tube", unitPrice: 135, stripPrice: 135, packPriceInfo: "10 gm Tube: ৳ 135.00",
      price: 135, discount: 5, imgKey: "cream", isMedicine: true, rx: true,
      indications: "Impetigo, infected minor cuts, folliculitis, and MRSA nasal/skin bacterial infections.",
      pharmacology: "Topical antibiotic inhibiting bacterial isoleucyl-tRNA synthetase.",
      dosageAdmin: "Apply small amount to affected area 3 times daily for up to 10 days.",
      interactions: "Do not mix with other topical creams on the same spot.",
      contra: "Hypersensitivity to mupirocin or polyethylene glycol.",
      sideEffect: "Mild localized stinging or itching.",
      precautions: "Avoid contact with eyes; complete full 5–10 day course.",
      pregnancy: "Generally safe for limited topical skin use.",
    },
    {
      name: "Nizoder / Dancet Anti-Dandruff Shampoo 100ml", generic: "Ketotifen", supplier: "Incepta Pharmaceuticals Ltd.",
      category: "Personal & Skin Care", subCategory: "Antifungal & Topical Creams", strength: "Ketoconazole 2%", dose: "Use twice weekly; leave 3-5 min",
      dosageForm: "Medicated Shampoo", packSize: "100 ml Bottle", unitPrice: 280, stripPrice: 280, packPriceInfo: "100 ml Bottle: ৳ 280.00",
      price: 280, discount: 10, imgKey: "sanitizer", isMedicine: true, rx: false,
      indications: "Severe dandruff, seborrheic dermatitis, and pityriasis versicolor on scalp or body.",
      pharmacology: "Inhibits fungal ergosterol synthesis targeting Malassezia yeast on scalp.",
      dosageAdmin: "Lather onto wet scalp, leave for 3–5 minutes, rinse thoroughly twice weekly for 4 weeks.",
      interactions: "None significant.",
      contra: "Hypersensitivity to ketoconazole.",
      sideEffect: "Mild scalp dryness.",
      precautions: "For external use only; avoid eye contact.",
      pregnancy: "Safe topically; rinse thoroughly.",
    },

    // 12 - First Aid & Surgical
    {
      name: "Savlon Antiseptic Liquid 500ml", generic: "Chlorhexidine Gluconate", supplier: "ACI Limited",
      category: "First Aid & Surgical", subCategory: "Antiseptics & Sanitizers", strength: "Chlorhexidine 0.3% + Cetrimide 3%", dose: "Dilute 1:20 with clean water",
      dosageForm: "Antiseptic Solution", packSize: "500 ml Bottle", unitPrice: 185, stripPrice: 185, packPriceInfo: "500 ml Family Bottle: ৳ 185.00",
      price: 185, discount: 5, imgKey: "sanitizer", isMedicine: true, rx: false,
      indications: "First-aid cleansing of cuts, grazes, minor burns, insect bites, and personal hygiene disinfection.",
      pharmacology: "Dual broad-spectrum antiseptic and cationic surfactant.",
      dosageAdmin: "Dilute 1 part Savlon in 20 parts water for wound cleansing.",
      interactions: "Inactivated by soaps; rinse soap away before applying.",
      contra: "Do not apply inside ear canal, brain/meninges, or eyes.",
      sideEffect: "Rare contact dermatitis.",
      precautions: "For external use only; dilute before skin application.",
      pregnancy: "Safe externally.",
    },
    {
      name: "Hexisol Hand Rub Antiseptic 250ml", generic: "Chlorhexidine Gluconate", supplier: "ACI Limited",
      category: "First Aid & Surgical", subCategory: "Antiseptics & Sanitizers", strength: "Chlorhexidine 0.5% + Isopropanol 70%", dose: "Rub 3 ml onto dry hands for 30 sec",
      dosageForm: "Hand Sanitizer", packSize: "250 ml Pump Bottle", unitPrice: 145, stripPrice: 145, packPriceInfo: "250 ml Pump Bottle: ৳ 145.00",
      price: 145, discount: 5, imgKey: "sanitizer", isMedicine: false, rx: false,
      indications: "Rapid hygienic and surgical hand disinfection killing 99.9% of bacteria and enveloped viruses.",
      pharmacology: "Fast-acting alcohol combined with persistent chlorhexidine residual protection.",
      dosageAdmin: "Dispense onto clean dry hands and rub all surfaces until completely dry.",
      interactions: "None.",
      contra: "Broken skin hypersensitivity.",
      sideEffect: "Occasional dryness.",
      precautions: "Flammable: keep away from open flames and heat.",
      pregnancy: "Safe externally.",
    },
    {
      name: "Povisep 10% Povidone-Iodine Solution 100ml", generic: "Povidone-Iodine", supplier: "Jayson / Square Standard",
      category: "First Aid & Surgical", subCategory: "Antiseptics & Sanitizers", strength: "10% w/v", dose: "Apply undiluted to wound area",
      dosageForm: "Topical Solution", packSize: "100 ml Bottle", unitPrice: 95, stripPrice: 95, packPriceInfo: "100 ml Drop Bottle: ৳ 95.00",
      price: 95, discount: 0, imgKey: "syrupBottle", isMedicine: true, rx: false,
      indications: "Pre-operative skin prep, traumatic lacerations, burns, surgical wound dressings, and skin disinfection.",
      pharmacology: "Slow-release iodophor destroying bacteria, fungi, spores, and viruses without stinging like tincture.",
      dosageAdmin: "Apply directly to cleaned wound 1–2 times daily and cover if needed.",
      interactions: "Do not use simultaneously with hydrogen peroxide or mercury antiseptics.",
      contra: "Iodine allergy, active thyroid disorders, neonates under 1 month.",
      sideEffect: "Temporary brown staining; rare local irritation.",
      precautions: "Avoid prolonged use over large burns in patients with thyroid disease.",
      pregnancy: "Avoid regular extensive use during pregnancy.",
    },
    {
      name: "3-Ply Surgical Face Mask (50s Box)", generic: "Surgical & First Aid Consumable", supplier: "ACI Limited",
      category: "First Aid & Surgical", subCategory: "Bandages & Masks", strength: "Melt-blown BFE >=98%", dose: "Wear nose clip upward & replace every 4-6h",
      dosageForm: "Protective Mask", packSize: "50 Masks Box", unitPrice: 4, stripPrice: 200, packPriceInfo: "50 Pieces Sealed Box: ৳ 200.00",
      price: 200, discount: 10, imgKey: "mask", isMedicine: false, rx: false,
      indications: "Respiratory droplet barrier against dust, allergens, bacteria, and clinical cross-contamination.",
      pharmacology: "3-layer non-woven polypropylene with high-filtration melt-blown middle layer.",
      dosageAdmin: "Pinch flexible nose bridge snugly over nose and pull pleats below chin.",
      interactions: "None.",
      contra: "Single-use disposable item.",
      sideEffect: "None.",
      precautions: "Dispose in closed bin after each use.",
      pregnancy: "Safe.",
    },
    {
      name: "Sterile Cotton Gauze Bandage Roll (4\" x 4m)", generic: "Surgical & First Aid Consumable", supplier: "ACI Limited",
      category: "First Aid & Surgical", subCategory: "Bandages & Masks", strength: "100% Bleached Absorbent Cotton", dose: "Secure sterile wound pad gently",
      dosageForm: "Surgical Bandage", packSize: "12 Rolls Pack", unitPrice: 30, stripPrice: 360, packPriceInfo: "12 Rolls Box: ৳ 360.00",
      price: 360, discount: 5, imgKey: "bandage", isMedicine: false, rx: false,
      indications: "Securing surgical dressings, splints, and sterile wound care.",
      pharmacology: "Breathable medical-grade sterile cotton weave.",
      dosageAdmin: "Wrap snugly without cutting off blood circulation.",
      interactions: "None.",
      contra: "Do not wrap tightly enough to cause numbness.",
      sideEffect: "None.",
      precautions: "Keep unused rolls in sealed dry wrapper.",
      pregnancy: "Safe.",
    },
    {
      name: "Elastic Crepe Compression Bandage (4\")", generic: "Surgical & First Aid Consumable", supplier: "ACI Limited",
      category: "First Aid & Surgical", subCategory: "Bandages & Masks", strength: "Washable Stretchable Cotton-Spandex", dose: "Wrap spirally with 50% overlap",
      dosageForm: "Compression Bandage", packSize: "1 Roll + Metal Clips", unitPrice: 110, stripPrice: 110, packPriceInfo: "1 Roll Sealed: ৳ 110.00",
      price: 110, discount: 0, imgKey: "bandage", isMedicine: false, rx: false,
      indications: "Joint sprains, strains, varicose vein support, and post-orthopedic swelling control.",
      pharmacology: "Provides uniform elastic compression reducing tissue edema.",
      dosageAdmin: "Start below injured joint and wrap upward with steady comfortable tension.",
      interactions: "None.",
      contra: "Severe peripheral arterial disease.",
      sideEffect: "Tingling if wrapped too tightly (re-wrap looser immediately).",
      precautions: "Remove at bedtime unless otherwise advised by physiotherapist.",
      pregnancy: "Safe.",
    },
    {
      name: "Complete Family & Travel First Aid Kit", generic: "Surgical & First Aid Consumable", supplier: "ACI Limited",
      category: "First Aid & Surgical", subCategory: "Bandages & Masks", strength: "35 Essential Pieces", dose: "Emergency wound & burn care",
      dosageForm: "First Aid Box", packSize: "1 Complete Kit", unitPrice: 650, stripPrice: 650, packPriceInfo: "Hard Case 35-Piece Kit: ৳ 650.00",
      price: 650, discount: 8, imgKey: "firstAid", isMedicine: false, rx: false,
      indications: "Home, car, office, and pharmacy emergency readiness containing bandages, antiseptic wipes, gauze, scissors, and plasters.",
      pharmacology: "Comprehensive sterile first-aid assortment.",
      dosageAdmin: "Clean wound first, disinfect, and dress with sterile gauze.",
      interactions: "None.",
      contra: "Seek hospital emergency care for deep arterial wounds.",
      sideEffect: "None.",
      precautions: "Restock used supplies promptly.",
      pregnancy: "Safe.",
    },

    // Additional essential Bangladeshi pharmacy SKUs to reach 60 authentic items
    {
      name: "Losectil 40mg Capsule", generic: "Omeprazole", supplier: "Eskayef Pharmaceuticals Ltd.",
      category: "Prescription Medicine", subCategory: "Gastric & Acidity", strength: "40 mg", dose: "1 capsule once daily",
      dosageForm: "Capsule", packSize: "10's Strip", unitPrice: 8.5, stripPrice: 85, packPriceInfo: "6 x 10: ৳ 510.00",
      price: 85, discount: 5, imgKey: "capsules1", isMedicine: true, rx: true,
      indications: "Severe GERD, erosive esophagitis, and healing of duodenal and gastric ulcers.",
      pharmacology: "High-strength proton pump inhibitor reducing gastric acidity.",
      dosageAdmin: "40 mg once daily 30 minutes before breakfast.",
      interactions: "Clopidogrel, diazepam, warfarin.",
      contra: "Hypersensitivity to omeprazole.",
      sideEffect: "Mild headache, nausea.",
      precautions: "Swallow capsule whole.",
      pregnancy: "Consult physician.",
    },
    {
      name: "Esomark 20mg Tablet", generic: "Esomeprazole", supplier: "Aristopharma Ltd.",
      category: "OTC Medicine", subCategory: "Gastric & Acidity", strength: "20 mg", dose: "1 tablet once daily",
      dosageForm: "Tablet", packSize: "10's Strip", unitPrice: 6.0, stripPrice: 60, packPriceInfo: "10 x 10: ৳ 600.00",
      price: 60, discount: 0, imgKey: "tabletsWhite", isMedicine: true, rx: false,
      indications: "Heartburn, acid reflux, gastritis, and dyspepsia.",
      pharmacology: "S-isomer PPI providing consistent 24-hour pH control.",
      dosageAdmin: "1 tablet once daily before meal.",
      interactions: "Clopidogrel, iron salts.",
      contra: "PPI allergy.",
      sideEffect: "Occasional headache.",
      precautions: "Take prior to breakfast.",
      pregnancy: "Consult doctor.",
    },
    {
      name: "Monas 4mg Chewable Tablet", generic: "Montelukast Sodium", supplier: "ACME / Square / Healthcare Standard",
      category: "Baby & Mother Care", subCategory: "Pediatric Care & ORS", strength: "4 mg", dose: "1 tablet at bedtime",
      dosageForm: "Chewable Tablet", packSize: "10's Strip", unitPrice: 8.5, stripPrice: 85, packPriceInfo: "3 x 10: ৳ 255.00",
      price: 85, discount: 5, imgKey: "blister2", isMedicine: true, rx: true,
      indications: "Pediatric asthma prophylaxis and allergic rhinitis in children aged 2 to 5 years.",
      pharmacology: "Leukotriene receptor antagonist decreasing childhood airway hyperresponsiveness.",
      dosageAdmin: "1 chewable 4 mg tablet once daily in the evening.",
      interactions: "Phenobarbital, rifampicin.",
      contra: "Hypersensitivity to montelukast.",
      sideEffect: "Mild headache or tummy ache.",
      precautions: "Parent supervision during chewing; not for acute wheezing rescue.",
      pregnancy: "Pediatric dosage.",
    },
    {
      name: "Montair 10mg Tablet", generic: "Montelukast Sodium", supplier: "Incepta Pharmaceuticals Ltd.",
      category: "Prescription Medicine", subCategory: "Asthma & Inhalers", strength: "10 mg", dose: "1 tablet once daily at night",
      dosageForm: "Tablet", packSize: "10's Strip", unitPrice: 16.0, stripPrice: 160, packPriceInfo: "3 x 10: ৳ 480.00",
      price: 160, discount: 5, imgKey: "blister4", isMedicine: true, rx: true,
      indications: "Chronic asthma prevention, nocturnal wheezing, and perennial allergic rhinitis.",
      pharmacology: "CysLT1 receptor antagonist blocking bronchoconstriction and mucosal edema.",
      dosageAdmin: "10 mg once daily in the evening.",
      interactions: "Enzyme inducers like rifampicin.",
      contra: "Hypersensitivity.",
      sideEffect: "Mild headache, rare vivid dreams.",
      precautions: "Continue regular maintenance dose even when symptom-free.",
      pregnancy: "Use only if advised.",
    },
    {
      name: "Zithrox 500mg Tablet", generic: "Azithromycin", supplier: "Eskayef Pharmaceuticals Ltd.",
      category: "Prescription Medicine", subCategory: "Antibiotics", strength: "500 mg", dose: "1 tablet daily for 3 days",
      dosageForm: "Tablet", packSize: "6's Pack", unitPrice: 35, stripPrice: 210, packPriceInfo: "6 Tablets Pack: ৳ 210.00",
      price: 210, discount: 5, imgKey: "antibioticPack", isMedicine: true, rx: true,
      indications: "Community-acquired respiratory infections, tonsillitis, bronchitis, and enteric fever.",
      pharmacology: "Tissue-penetrating macrolide antibiotic.",
      dosageAdmin: "500 mg once daily for 3 days (or 5 days per doctor).",
      interactions: "Antacids, warfarin, digoxin.",
      contra: "Macrolide allergy.",
      sideEffect: "Mild nausea or loose stool.",
      precautions: "Take 1 hour before or 2 hours after antacids.",
      pregnancy: "Category B.",
    },
    {
      name: "Fexofast 120mg Tablet", generic: "Fexofenadine Hydrochloride", supplier: "Beximco Pharmaceuticals PLC.",
      category: "OTC Medicine", subCategory: "Allergy & Cold", strength: "120 mg", dose: "1 tablet once daily",
      dosageForm: "Tablet", packSize: "10's Strip", unitPrice: 8.5, stripPrice: 85, packPriceInfo: "5 x 10: ৳ 425.00",
      price: 85, discount: 5, imgKey: "blister1", isMedicine: true, rx: false,
      indications: "Daytime non-drowsy relief from allergic rhinitis, sneezing, and itchy throat.",
      pharmacology: "Peripherally selective H1 antagonist.",
      dosageAdmin: "120 mg once daily with water.",
      interactions: "Mineral antacids and fruit juice reduce absorption.",
      contra: "Hypersensitivity.",
      sideEffect: "Minimal.",
      precautions: "Take with water only.",
      pregnancy: "Consult physician.",
    },
    {
      name: "Amlovas 5mg Tablet", generic: "Amlodipine", supplier: "Square Pharmaceuticals PLC.",
      category: "Prescription Medicine", subCategory: "Heart & Blood Pressure", strength: "5 mg", dose: "1 tablet once daily",
      dosageForm: "Tablet", packSize: "10's Strip", unitPrice: 5.0, stripPrice: 50, packPriceInfo: "10 x 10: ৳ 500.00",
      price: 50, discount: 0, imgKey: "tabletsWhite", isMedicine: true, rx: true,
      indications: "High blood pressure and chronic stable angina.",
      pharmacology: "Long-acting vascular selective calcium antagonist.",
      dosageAdmin: "5 mg once daily at consistent time.",
      interactions: "High-dose simvastatin, strong CYP3A4 inhibitors.",
      contra: "Severe hypotension.",
      sideEffect: "Mild ankle swelling, flushing.",
      precautions: "Monitor blood pressure regularly.",
      pregnancy: "Consult cardiologist.",
    },
    {
      name: "Osalan / Osartil 50mg Tablet", generic: "Losartan Potassium", supplier: "Healthcare Pharmaceuticals Ltd.",
      category: "Prescription Medicine", subCategory: "Heart & Blood Pressure", strength: "50 mg", dose: "1 tablet once daily",
      dosageForm: "Tablet", packSize: "10's Strip", unitPrice: 8.0, stripPrice: 80, packPriceInfo: "5 x 10: ৳ 400.00",
      price: 80, discount: 5, imgKey: "blister3", isMedicine: true, rx: true,
      indications: "Hypertension, kidney protection in Type 2 diabetes, and heart failure.",
      pharmacology: "AT1 angiotensin receptor blocker.",
      dosageAdmin: "50 mg once daily.",
      interactions: "Potassium-sparing diuretics, NSAIDs.",
      contra: "Pregnancy.",
      sideEffect: "Mild dizziness on standing.",
      precautions: "Check serum creatinine & potassium.",
      pregnancy: "Contraindicated in pregnancy.",
    },
    {
      name: "Rosuva / Atorva 20mg Tablet", generic: "Atorvastatin", supplier: "Square Pharmaceuticals PLC.",
      category: "Prescription Medicine", subCategory: "Heart & Blood Pressure", strength: "20 mg", dose: "1 tablet at night",
      dosageForm: "Tablet", packSize: "10's Strip", unitPrice: 18.0, stripPrice: 180, packPriceInfo: "3 x 10: ৳ 540.00",
      price: 180, discount: 6, imgKey: "blister2", isMedicine: true, rx: true,
      indications: "High cholesterol and secondary cardiovascular risk reduction.",
      pharmacology: "Lipid-lowering HMG-CoA reductase inhibitor.",
      dosageAdmin: "20 mg once daily in the evening.",
      interactions: "Fibrates, macrolides, azole antifungals.",
      contra: "Active liver disease, pregnancy.",
      sideEffect: "Rare muscle ache.",
      precautions: "Combine with low-cholesterol diet.",
      pregnancy: "Contraindicated.",
    },
    {
      name: "Pantodax / Pantonix 20mg Tablet", generic: "Pantoprazole", supplier: "Incepta Pharmaceuticals Ltd.",
      category: "OTC Medicine", subCategory: "Gastric & Acidity", strength: "20 mg", dose: "1 tablet before breakfast",
      dosageForm: "Tablet", packSize: "14's Strip", unitPrice: 7.0, stripPrice: 98, packPriceInfo: "5 x 14: ৳ 490.00",
      price: 98, discount: 5, imgKey: "tabletsWhite", isMedicine: true, rx: false,
      indications: "GERD, heartburn, and mild acid-related dyspepsia.",
      pharmacology: "Long-acting gastric acid suppressant.",
      dosageAdmin: "20 mg once daily before morning meal.",
      interactions: "Ketoconazole, atazanavir.",
      contra: "Hypersensitivity.",
      sideEffect: "Mild headache.",
      precautions: "Swallow whole.",
      pregnancy: "Consult doctor.",
    },
    {
      name: "Motigut 10mg Tablet", generic: "Domperidone", supplier: "Square Pharmaceuticals PLC.",
      category: "OTC Medicine", subCategory: "Gastric & Acidity", strength: "10 mg", dose: "1 tablet before meal",
      dosageForm: "Tablet", packSize: "10's Strip", unitPrice: 3.5, stripPrice: 35, packPriceInfo: "10 x 10: ৳ 350.00",
      price: 35, discount: 0, imgKey: "blister1", isMedicine: true, rx: false,
      indications: "Nausea, vomiting, bloating, and gastric fullness.",
      pharmacology: "Prokinetic dopamine D2 blocker.",
      dosageAdmin: "10 mg 3 times daily 15–30 minutes before food.",
      interactions: "Ketoconazole, erythromycin.",
      contra: "GI obstruction, cardiac QT prolongation.",
      sideEffect: "Dry mouth.",
      precautions: "Short-term symptom relief only.",
      pregnancy: "Consult doctor.",
    },
    {
      name: "Calbo-D (Calcium 500mg + Vit D3)", generic: "Calcium + Vitamin D3", supplier: "Square Pharmaceuticals PLC.",
      category: "Vitamins & Supplements", subCategory: "Calcium & Vitamin D", strength: "500 mg + 200 IU", dose: "1 tablet twice daily",
      dosageForm: "Tablet", packSize: "30's Bottle", unitPrice: 10.0, stripPrice: 300, packPriceInfo: "30 Tablets Jar: ৳ 300.00",
      price: 300, discount: 8, imgKey: "vitB", isMedicine: true, rx: false,
      indications: "Calcium & Vitamin D deficiency, pregnancy & lactation support, osteoporosis prevention.",
      pharmacology: "Elemental calcium paired with Vitamin D3.",
      dosageAdmin: "1 tablet 1–2 times daily after food.",
      interactions: "Separate from iron & thyroid pills by 2–4 hours.",
      contra: "Hypercalcemia, kidney stones.",
      sideEffect: "Mild constipation.",
      precautions: "Drink plenty of water.",
      pregnancy: "Recommended under antenatal care.",
    },
    {
      name: "Osteocare / Ostocal-D Tablet", generic: "Calcium + Vitamin D3", supplier: "Eskayef Pharmaceuticals Ltd.",
      category: "Vitamins & Supplements", subCategory: "Calcium & Vitamin D", strength: "500 mg + 400 IU", dose: "1 tablet daily",
      dosageForm: "Tablet", packSize: "30's Bottle", unitPrice: 13.0, stripPrice: 390, packPriceInfo: "30 Tablets Bottle: ৳ 390.00",
      price: 390, discount: 10, imgKey: "vitPrenatal", isMedicine: true, rx: false,
      indications: "Bone density maintenance, post-menopausal bone health, and Vitamin D3 insufficiency.",
      pharmacology: "Higher 400 IU D3 boosts calcium absorption.",
      dosageAdmin: "1 tablet once or twice daily after meals.",
      interactions: "Tetracyclines, levothyroxine.",
      contra: "Hypercalcemia.",
      sideEffect: "Rare GI bloating.",
      precautions: "Keep bottle tightly capped.",
      pregnancy: "Safe at standard dose.",
    },
    {
      name: "Zinc-B Syrup 100ml", generic: "Zinc Sulfate Monohydrate", supplier: "Renata PLC.",
      category: "Baby & Mother Care", subCategory: "Pediatric Care & ORS", strength: "10 mg/5 ml + B-Complex", dose: "5 ml twice daily",
      dosageForm: "Syrup", packSize: "100 ml Bottle", unitPrice: 75, stripPrice: 75, packPriceInfo: "100 ml Bottle: ৳ 75.00",
      price: 75, discount: 0, imgKey: "syrupBottle", isMedicine: true, rx: false,
      indications: "Pediatric appetite stimulation, post-illness recovery, immunity, and diarrheal recovery.",
      pharmacology: "Combines essential Zinc with energy-releasing B-complex vitamins.",
      dosageAdmin: "Children: 5 ml twice daily; Infants: 2.5 ml twice daily after food.",
      interactions: "Separate from fluoroquinolone antibiotics.",
      contra: "Known hypersensitivity.",
      sideEffect: "Well tolerated.",
      precautions: "Shake bottle well before each dose.",
      pregnancy: "Safe.",
    },
    {
      name: "Comet 850mg Tablet", generic: "Metformin Hydrochloride", supplier: "Square Pharmaceuticals PLC.",
      category: "Diabetic Care", subCategory: "Diabetes Medicines", strength: "850 mg", dose: "1 tablet 1-2 times daily with meals",
      dosageForm: "Tablet", packSize: "10's Strip", unitPrice: 5.5, stripPrice: 55, packPriceInfo: "10 x 10: ৳ 550.00",
      price: 55, discount: 5, imgKey: "tabletsBottle", isMedicine: true, rx: true,
      indications: "Glycemic control in overweight Type 2 diabetic adults.",
      pharmacology: "Reduces hepatic gluconeogenesis and enhances glucose uptake.",
      dosageAdmin: "850 mg once or twice daily with food.",
      interactions: "Alcohol, iodinated contrast dyes.",
      contra: "Severe kidney disease.",
      sideEffect: "Mild GI upset initially.",
      precautions: "Take during or right after meals.",
      pregnancy: "Consult endocrinologist.",
    },
    {
      name: "Diamicron / Secrin 1mg Tablet", generic: "Glimepiride", supplier: "Healthcare Pharmaceuticals Ltd.",
      category: "Diabetic Care", subCategory: "Diabetes Medicines", strength: "1 mg", dose: "1 tablet before breakfast",
      dosageForm: "Tablet", packSize: "10's Strip", unitPrice: 4.5, stripPrice: 45, packPriceInfo: "5 x 10: ৳ 225.00",
      price: 45, discount: 0, imgKey: "tabletsWhite", isMedicine: true, rx: true,
      indications: "Initial low-dose Type 2 diabetes blood sugar lowering.",
      pharmacology: "Enhances physiological insulin release.",
      dosageAdmin: "1 mg once daily before breakfast.",
      interactions: "Beta-blockers may mask hypoglycemia warning signs.",
      contra: "Type 1 diabetes, DKA.",
      sideEffect: "Hypoglycemia if meal skipped.",
      precautions: "Carry glucose tablets or candy for low blood sugar.",
      pregnancy: "Insulin preferred during pregnancy.",
    },
    {
      name: "Bexitrol-F 50/250 Inhaler", generic: "Budesonide + Formoterol", supplier: "Beximco Pharmaceuticals PLC.",
      category: "Prescription Medicine", subCategory: "Asthma & Inhalers", strength: "50 mcg + 250 mcg", dose: "1 puff twice daily",
      dosageForm: "MDI Inhaler", packSize: "120 Puffs Inhaler", unitPrice: 520, stripPrice: 520, packPriceInfo: "120 Doses Canister: ৳ 520.00",
      price: 520, discount: 5, imgKey: "inhaler", isMedicine: true, rx: true,
      indications: "Daily controller therapy for persistent asthma and COPD.",
      pharmacology: "Long-acting bronchodilator + anti-inflammatory corticosteroid.",
      dosageAdmin: "1 inhalation twice daily morning and evening; rinse mouth after.",
      interactions: "Strong CYP3A4 inhibitors, beta-blockers.",
      contra: "Acute status asthmaticus.",
      sideEffect: "Hoarse voice, oral thrush if not rinsed.",
      precautions: "Always rinse mouth with water and spit after use.",
      pregnancy: "Physician supervision required.",
    },
    {
      name: "Hexisol Pre-Surgical Rub 500ml", generic: "Chlorhexidine Gluconate", supplier: "ACI Limited",
      category: "First Aid & Surgical", subCategory: "Antiseptics & Sanitizers", strength: "0.5% Chlorhexidine in 70% Alcohol", dose: "Rub onto clean dry hands",
      dosageForm: "Antiseptic Rub", packSize: "500 ml Dispenser", unitPrice: 260, stripPrice: 260, packPriceInfo: "500 ml Dispenser Bottle: ৳ 260.00",
      price: 260, discount: 8, imgKey: "sanitizer", isMedicine: false, rx: false,
      indications: "Hospital, clinic, and pharmacy counter rapid hand antisepsis.",
      pharmacology: "Broad-spectrum alcohol + chlorhexidine disinfectant.",
      dosageAdmin: "Apply 3–5 ml and rub hands for 30 seconds until dry.",
      interactions: "None.",
      contra: "Open deep wounds.",
      sideEffect: "Mild skin dryness.",
      precautions: "Flammable liquid; keep away from heat.",
      pregnancy: "Safe externally.",
    },
    {
      name: "Ciprocin Eye/Ear Drops 10ml", generic: "Ciprofloxacin", supplier: "Square Pharmaceuticals PLC.",
      category: "Prescription Medicine", subCategory: "Eye & Ear Drops", strength: "0.3% w/v", dose: "1-2 drops every 4 hours",
      dosageForm: "Sterile Drops", packSize: "10 ml Bottle", unitPrice: 40, stripPrice: 40, packPriceInfo: "10 ml Dropper Bottle: ৳ 40.00",
      price: 40, discount: 0, imgKey: "eyeDrops", isMedicine: true, rx: true,
      indications: "Bacterial conjunctivitis, corneal ulcers, and acute otitis externa.",
      pharmacology: "Bactericidal fluoroquinolone ophthalmic/otic drop.",
      dosageAdmin: "1–2 drops into affected eye or ear 3–4 times daily for 7 days.",
      interactions: "Space other eye drops by 5–10 minutes.",
      contra: "Quinolone hypersensitivity.",
      sideEffect: "Transient mild ocular burning.",
      precautions: "Do not touch nozzle tip; discard 1 month after opening.",
      pregnancy: "Consult doctor.",
    },
    {
      name: "Viodin 10% Antiseptic Ointment 15gm", generic: "Povidone-Iodine", supplier: "Square Pharmaceuticals PLC.",
      category: "Personal & Skin Care", subCategory: "Antifungal & Topical Creams", strength: "10% Ointment", dose: "Apply 1-2 times daily to wound",
      dosageForm: "Topical Ointment", packSize: "15 gm Tube", unitPrice: 45, stripPrice: 45, packPriceInfo: "15 gm Tube: ৳ 45.00",
      price: 45, discount: 0, imgKey: "cream", isMedicine: true, rx: false,
      indications: "Minor burns, infected abrasions, lacerations, and post-surgical dressing protection.",
      pharmacology: "Slow-release iodine antimicrobial ointment preventing wound sepsis.",
      dosageAdmin: "Clean affected skin and apply thin layer 1–2 times daily.",
      interactions: "Avoid concurrent hydrogen peroxide.",
      contra: "Iodine allergy, active thyroid disorders.",
      sideEffect: "Mild temporary staining.",
      precautions: "External use only.",
      pregnancy: "Consult doctor for extensive use.",
    },
    {
      name: "Ceevit Forte 1000mg Effervescent Tablet", generic: "Vitamin C (Ascorbic Acid)", supplier: "Square Pharmaceuticals PLC.",
      category: "Vitamins & Supplements", subCategory: "Multivitamins & Minerals", strength: "1000 mg", dose: "1 tablet dissolved in 1 glass of water daily",
      dosageForm: "Effervescent Tablet", packSize: "10's Tube", unitPrice: 15.0, stripPrice: 150, packPriceInfo: "10 Tablets Tube: ৳ 150.00",
      price: 150, discount: 10, imgKey: "bannerVitamins", isMedicine: true, rx: false,
      indications: "High-potency immune defense, severe fatigue recovery, colds, and collagen tissue healing.",
      pharmacology: "Effervescent Vitamin C dissolving rapidly into refreshing citrus drink for high absorption.",
      dosageAdmin: "Drop 1 tablet into a glass (200 ml) of cold water and drink once fizzing stops.",
      interactions: "Enhances iron uptake.",
      contra: "Severe renal stones/hyperoxaluria.",
      sideEffect: "Rare mild stomach acidity if taken fasting.",
      precautions: "Close tube cap tightly after taking out tablet.",
      pregnancy: "Consult physician for 1000 mg dose.",
    },
    {
      name: "Alatrol Pediatric Syrup 60ml", generic: "Cetirizine Hydrochloride", supplier: "Square Pharmaceuticals PLC.",
      category: "Baby & Mother Care", subCategory: "Pediatric Care & ORS", strength: "5 mg/5 ml", dose: "2.5-5 ml once daily",
      dosageForm: "Syrup", packSize: "60 ml Bottle", unitPrice: 38, stripPrice: 38, packPriceInfo: "60 ml Bottle: ৳ 38.00",
      price: 38, discount: 0, imgKey: "syrupBottle", isMedicine: true, rx: false,
      indications: "Childhood seasonal allergy, sneezing, hives, and allergic skin itching.",
      pharmacology: "Gentle pediatric antihistamine syrup.",
      dosageAdmin: "Children 2–6 years: 2.5 ml twice daily or 5 ml once daily.",
      interactions: "Avoid unnecessary sedatives.",
      contra: "Severe kidney disease.",
      sideEffect: "Mild sleepiness.",
      precautions: "Use calibrated measuring cap.",
      pregnancy: "Pediatric product.",
    },
  ].map((p) => ({ ...p, storage: stdStore }));
}

async function runSeed() {
  try {
    console.log("=== MediSynthia Real Medical Database Seeder ===");
    if (!process.env.DB_URL) {
      throw new Error("DB_URL missing from medisynthia-backend/.env");
    }

    await connectionDB();

    const verifiedImgs = await verifyImagePool();

    // Verify existing user accounts BEFORE and AFTER to ensure 0 modifications
    const [userBefore, adminBefore, retailerBefore] = await Promise.all([
      User.countDocuments({}),
      Admin.countDocuments({}),
      Retailer.countDocuments({}),
    ]);

    console.log("Clearing catalog & banner collections ONLY (all user accounts preserved)...");
    await Promise.all([
      BannerAdd.deleteMany({}),
      Products.deleteMany({}),
      SubCategory.deleteMany({}),
      Category.deleteMany({}),
      Supplier.deleteMany({}),
      Generic.deleteMany({}),
    ]);

    // 1. Seed 5 Real Medical Banners
    const bannerSpecs = [
      {
        addId: "BAN-001",
        addNumber: "1",
        addDescription: "Genuine Medicines & Healthcare Supplies Delivered Fast Across Bangladesh",
        addImgUrl: verifiedImgs.bannerPharmacy,
        activeStatus: true,
      },
      {
        addId: "BAN-002",
        addNumber: "2",
        addDescription: "Verified Pharmacist Support & Prescription Upload Service Available",
        addImgUrl: verifiedImgs.bannerPharmacist,
        activeStatus: true,
      },
      {
        addId: "BAN-003",
        addNumber: "3",
        addDescription: "Home Diagnostic Care — BP Monitors, Glucometers & Oximeters",
        addImgUrl: verifiedImgs.bannerDiagnostic,
        activeStatus: true,
      },
      {
        addId: "BAN-004",
        addNumber: "4",
        addDescription: "Trusted Everyday OTC Relief & Chronic Care Refills",
        addImgUrl: verifiedImgs.bannerTablets,
        activeStatus: true,
      },
      {
        addId: "BAN-005",
        addNumber: "5",
        addDescription: "Daily Immunity Boosters, Vitamin C, Vitamin D3 & Multivitamins",
        addImgUrl: verifiedImgs.bannerVitamins,
        activeStatus: true,
      },
    ];
    const createdBanners = await BannerAdd.insertMany(bannerSpecs);

    // 2. Seed 8 Categories
    const categoryDocs = CATEGORIES_DATA.map((c) => ({
      name: c.name,
      slug: slugify(c.name),
      description: c.desc,
      imageUrl: verifiedImgs[c.imgKey],
      discountPercentage: c.discount,
    }));
    const createdCategories = await Category.insertMany(categoryDocs);
    const catMap = Object.fromEntries(createdCategories.map((c) => [c.name, c]));

    // 3. Seed 20 SubCategories
    const subCatDocs = SUBCATEGORIES_DATA.map((sc) => ({
      name: sc.name,
      slug: slugify(sc.name),
      category: catMap[sc.category]._id,
      description: `${sc.name} under ${sc.category}`,
      imageUrl: verifiedImgs[sc.imgKey],
      discountPercentage: 0,
    }));
    const createdSubCategories = await SubCategory.insertMany(subCatDocs);
    const subCatMap = Object.fromEntries(createdSubCategories.map((sc) => [sc.name, sc]));

    // 4. Seed 10 Suppliers
    const supplierDocs = SUPPLIERS_DATA.map((s) => ({
      name: s.name,
      description: s.desc,
      imageUrl: verifiedImgs[s.imgKey],
    }));
    const createdSuppliers = await Supplier.insertMany(supplierDocs);
    const supplierMap = Object.fromEntries(createdSuppliers.map((s) => [s.name, s]));

    // 5. Seed 42 Generics
    const genericDocs = GENERICS_DATA.map((name) => ({
      name,
      description: `${name} pharmaceutical active formulation`,
    }));
    const createdGenerics = await Generic.insertMany(genericDocs);

    // 6. Seed 60 Real Medical Products
    const catalogSpecs = buildProductsCatalog();
    const seenSlugs = new Set();
    const productDocs = catalogSpecs.map((item, index) => {
      let baseSlug = slugify(item.name);
      let finalSlug = baseSlug;
      let counter = 1;
      while (seenSlugs.has(finalSlug)) {
        finalSlug = `${baseSlug}-${counter++}`;
      }
      seenSlugs.add(finalSlug);

      const catObj = catMap[item.category];
      const subObj = subCatMap[item.subCategory];
      const supObj = supplierMap[item.supplier];

      const seo = buildProductSeo({
        productName: item.name,
        productGeneric: item.generic,
        strength: item.strength,
        productDescription: item.indications,
        manufacturer: item.supplier,
        dosageForm: item.dosageForm,
        slug: finalSlug,
        productPrice: item.price,
        discountPercentage: item.discount,
      });

      return {
        productId: `MED-${1001 + index}`,
        productName: item.name,
        productGeneric: item.generic,
        productSupplierName: item.supplier,
        manufacturer: item.supplier,
        strength: item.strength,
        dose: item.dose,
        dosageForm: item.dosageForm,
        packSize: item.packSize,

        category: catObj ? catObj._id : undefined,
        subCategory: subObj ? subObj._id : undefined,
        supplier: supObj ? supObj._id : undefined,

        productImgUrl: verifiedImgs[item.imgKey],
        productDescription: `${item.indications}\n\nDosage & Administration: ${item.dosageAdmin}`,
        sideEffect: item.sideEffect,

        unitPrice: item.unitPrice,
        stripPrice: item.stripPrice,
        packPriceInfo: item.packPriceInfo,
        indications: item.indications,
        pharmacology: item.pharmacology,
        dosageAdministration: item.dosageAdmin,
        drugInteractions: item.interactions,
        contraindications: item.contra,
        precautionsWarnings: item.precautions,
        pregnancyLactation: item.pregnancy,
        storageConditions: item.storage,

        isAvailable: true,
        approvalStatus: "approved",
        productPrice: item.price,
        discountPercentage: item.discount,
        isCallForPrice: false,

        isMedicine: item.isMedicine,
        prescriptionRequired: item.rx,

        slug: finalSlug,
        canonicalUrl: `/product/${finalSlug}`,
        metaTitle: seo.metaTitle,
        metaDescription: seo.metaDescription,
        keywords: seo.keywords,
      };
    });

    const createdProducts = await Products.insertMany(productDocs);

    const [userAfter, adminAfter, retailerAfter] = await Promise.all([
      User.countDocuments({}),
      Admin.countDocuments({}),
      Retailer.countDocuments({}),
    ]);

    const sampleProduct = createdProducts[0];
    console.log("\n=== Seed Summary ===");
    console.log(`Banners seeded:       ${createdBanners.length}`);
    console.log(`Categories seeded:    ${createdCategories.length}`);
    console.log(`SubCategories seeded: ${createdSubCategories.length}`);
    console.log(`Suppliers seeded:     ${createdSuppliers.length}`);
    console.log(`Generics seeded:      ${createdGenerics.length}`);
    console.log(`Products seeded:      ${createdProducts.length}`);
    console.log(`Sample canonicalUrl:  ${sampleProduct.canonicalUrl} (slug: ${sampleProduct.slug})`);
    console.log("\n=== Preserved Accounts (Unchanged) ===");
    console.log(`Users:     ${userBefore} -> ${userAfter}`);
    console.log(`Admins:    ${adminBefore} -> ${adminAfter}`);
    console.log(`Retailers: ${retailerBefore} -> ${retailerAfter}`);

    await mongoose.connection.close();
    console.log("\nDatabase connection closed cleanly.");
    process.exit(0);
  } catch (err) {
    console.error("Seed failed:", err);
    try {
      await mongoose.connection.close();
    } catch {}
    process.exit(1);
  }
}

runSeed();
