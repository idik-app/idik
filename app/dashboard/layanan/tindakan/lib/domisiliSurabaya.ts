export type DomisiliCategory = "surabaya" | "luar_surabaya" | "kosong";

const EXPLICIT_SURABAYA_CITY_RE =
  /(?:\bkota\s+surabaya\b|\bsby\b|(?:^|[,;\s(])surabaya(?=$|[,;\s)./0-9]))/i;

const STREET_PREFIX_SURABAYA_RE =
  /\b(?:jl\.?|jalan|jln\.?|raya)\s+surabaya\b/i;

const EXTERNAL_REGIONS = [
  "sidoarjo",
  "gresik",
  "bangkalan",
  "sampang",
  "pamekasan",
  "sumenep",
  "madura",
  "lamongan",
  "mojokerto",
  "jombang",
  "pasuruan",
  "probolinggo",
  "malang",
  "kota batu",
  "kediri",
  "blitar",
  "tulungagung",
  "trenggalek",
  "nganjuk",
  "madiun",
  "magetan",
  "ngawi",
  "ponorogo",
  "pacitan",
  "tuban",
  "bojonegoro",
  "lumajang",
  "jember",
  "bondowoso",
  "situbondo",
  "banyuwangi",
  "jakarta",
  "bogor",
  "depok",
  "tangerang",
  "bekasi",
  "bandung",
  "cirebon",
  "semarang",
  "solo",
  "surakarta",
  "yogyakarta",
  "jogja",
  "sleman",
  "bantul",
  "denpasar",
  "bali",
  "lombok",
  "mataram",
  "kota kupang",
  "makassar",
  "manado",
  "palu",
  "kendari",
  "banjarmasin",
  "balikpapan",
  "samarinda",
  "pontianak",
  "palangkaraya",
  "palembang",
  "medan",
  "padang",
  "pekanbaru",
  "jambi",
  "lampung",
  "bengkulu",
  "aceh",
  "ambon",
  "jayapura",
  "sorong",
  "papua",
  "kalimantan",
  "sulawesi",
  "sumatera",
  "sumatra",
  "jawa barat",
  "jawa tengah",
  "banten",
  "ntb",
  "ntt",
] as const;

const EXTERNAL_REGION_RE = new RegExp(
  `(?<!\\b(?:jl\\.?|jalan|jln\\.?|gg\\.?|gang)\\s+)\\b(?:${EXTERNAL_REGIONS.join("|")})\\b`,
  "i",
);

const EXTERNAL_KAB_RE = /\bkab(?:upaten)?\.?\s+(?!surabaya\b)[a-z]{3,}/i;

const SURABAYA_DISTRICTS_AND_AREAS = [
  "asemrowo",
  "benowo",
  "bubutan",
  "bulak",
  "dukuh pakis",
  "gayungan",
  "genteng",
  "gubeng",
  "gunung anyar",
  "jambangan",
  "karang pilang",
  "karangpilang",
  "kenjeran",
  "krembangan",
  "lakarsantri",
  "mulyorejo",
  "pabean cantian",
  "pakal",
  "rungkut",
  "sambikerep",
  "sawahan",
  "semampir",
  "simokerto",
  "sukolilo",
  "sukomanunggal",
  "tambaksari",
  "tandes",
  "tegalsari",
  "tenggilis mejoyo",
  "wiyung",
  "wonocolo",
  "wonokromo",
  "manukan",
  "pacarkeling",
  "pacar keling",
  "pacar kembang",
  "baratajaya",
  "nyamplungan",
  "kapasari",
  "kapasan",
  "kapas madya",
  "dukuh kupang",
  "kupang gunung",
  "kupang jaya",
  "kupang panjaan",
  "kupang segunting",
  "genting",
  "kalianak",
  "gadukan",
  "sidotopo",
  "pegirian",
  "wonokusumo",
  "dupak",
  "tanjung perak",
  "perak barat",
  "perak timur",
  "kalimas",
  "keputih",
  "klampis",
  "kertajaya",
  "ngagel",
  "darmo",
  "ketintang",
  "jemursari",
  "siwalankerto",
  "kutisari",
  "kendangsari",
  "medokan",
  "babatan pilang",
  "lidah kulon",
  "lidah wetan",
  "margomulyo",
  "karang menjangan",
  "pogot",
  "bulak banteng",
  "tanah kali kedinding",
  "sidoyoso",
  "simolawang",
  "tambakrejo",
  "bongkaran",
  "morokrembangan",
  "petemon",
  "banyu urip",
  "banyuurip",
  "kupang krajan",
  "putat jaya",
  "ploso",
] as const;

const SURABAYA_AREA_RE = new RegExp(
  `\\b(?:${SURABAYA_DISTRICTS_AND_AREAS.join("|")})\\b`,
  "i",
);

export function classifyDomisiliSurabaya(alamat: unknown): DomisiliCategory {
  const raw = String(alamat ?? "").trim();
  if (!raw || /^[-—._/0]+$/.test(raw)) return "kosong";

  const text = raw.replace(/\s+/g, " ");
  const hasExternalRegion = EXTERNAL_REGION_RE.test(text) || EXTERNAL_KAB_RE.test(text);
  const hasExplicitSby = EXPLICIT_SURABAYA_CITY_RE.test(text);

  if (hasExplicitSby) {
    // Hindari salah klasifikasi alamat luar kota yang kebetulan berada di "Jl. Raya Surabaya, Sidoarjo"
    const onlyStreetSurabaya =
      STREET_PREFIX_SURABAYA_RE.test(text) &&
      !/\bkota\s+surabaya\b|\bsby\b/i.test(text) &&
      !/surabaya\s*$/i.test(text);
    if (onlyStreetSurabaya && hasExternalRegion) {
      return "luar_surabaya";
    }
    return "surabaya";
  }

  if (hasExternalRegion) {
    return "luar_surabaya";
  }

  if (SURABAYA_AREA_RE.test(text)) {
    return "surabaya";
  }

  return "luar_surabaya";
}
