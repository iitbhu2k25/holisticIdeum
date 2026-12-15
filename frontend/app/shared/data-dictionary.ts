import { DATASET_CATEGORIES, type DatasetCategory } from "./config";

export type DataOrigin = "dss" | "external";

export type DictionaryEntry = {
  id: string;
  pillarKey: DatasetCategory;
  pillarNumber: number;
  pillarLabel: string;
  parameter: string;
  /** Clean label without leading en-dash, used for matching and dropdown values. */
  cleanName: string;
  parentParameter: string;
  isSubParameter: boolean;
  dataType: string;
  source: string;
  remark: string;
  origin: DataOrigin;
};

export type DictionaryPillar = {
  number: number;
  key: DatasetCategory;
  title: string;
  subtitle: string;
  color: string;
  entries: DictionaryEntry[];
};

type RawRow = readonly [parameter: string, dataType: string, source: string, remark: string];

type RawPillar = {
  number: number;
  key: DatasetCategory;
  title: string;
  subtitle: string;
  rows: RawRow[];
};

const RAW_PILLARS: RawPillar[] = [
  {
    number: 1,
    key: "aviral",
    title: "Aviral Ganga",
    subtitle: "Continuous, uninterrupted flow — water quantity, hydrology, groundwater & recharge.",
    rows: [
      ["River flow (discharge Q)", "Table / CSV", "Field survey", "How much water flows at each station, measured over time"],
      ["– Daily discharge", "Table / CSV", "CWC / Field gauging", "Daily mean flow (m³/s) at each gauge station"],
      ["– Monthly / annual mean discharge", "Table / CSV", "CWC / Analysis", "Average flow for each month and year"],
      ["– Peak / flood discharge", "Table / CSV", "CWC / Field survey", "Highest flow during monsoon floods"],
      ["– Lean-season (low) flow", "Table / CSV", "Field survey", "Lowest flow in the dry season"],
      ["– Water level / stage", "Table / CSV", "Gauge / Field survey", "Height of the water surface at each station"],
      ["– Stage–discharge (rating) curve", "Table / Report", "Analysis", "Link between water level and flow at a station"],
      ["– Flow velocity", "Table / CSV", "ADCP / Current meter", "Speed of water across the channel"],
      ["– Flow duration curve", "Table / CSV/ PNG", "Analysis", "How often each flow level is reached or exceeded"],
      ["Tributary flow", "Table / CSV", "Field survey", "Flow of water in the tributaries"],
      ["– Tributary discharge at confluence", "Table / CSV", "Field survey", "Flow where the tributary joins the main river"],
      ["– Seasonal tributary flow (monsoon / lean)", "Table / CSV", "Field survey / CWC", "How tributary flow changes between seasons"],
      ["– Tributary contribution to main river", "Table / CSV", "Analysis", "Share (%) of main-river flow from each tributary"],
      ["Drain flow", "Table / CSV", "Field survey", "Flow of water coming out of drains"],
      ["– Drain discharge — dry- weather flow", "Table / CSV", "Field survey", "Steady flow from a drain on non-rain days (MLD)"],
      ["– Drain discharge — wet- weather / storm flow", "Table / CSV", "Field survey", "Flow from a drain during and after rain"],
      ["– Drain load contribution to river", "Table / CSV", "Analysis", "Share of river flow coming from each drain"],
      ["Rainfall", "Table / CSV", "IMD", "Daily rainfall over the basin"],
      ["– Daily rainfall", "Table / CSV", "IMD", "Rain per day at each station / grid"],
      ["– Monthly / annual rainfall", "Table / CSV", "IMD / Analysis", "Total rain per month and year"],
      ["– Monsoon vs non- monsoon rainfall", "Table / CSV", "IMD / Analysis", "Split of rain between seasons"],
      ["– Extreme rainfall events", "Table / CSV", "IMD / Analysis", "Heavy-rain days and intensity"],
      ["Temperature", "Table / CSV", "IMD", "Daily temperature over the basin"],
      ["– Daily maximum / minimum temperature", "Table / CSV", "IMD", "Highest and lowest temperature each day"],
      ["– Monthly / annual mean temperature", "Table / CSV", "IMD / Analysis", "Average temperature per month and year"],
      ["– Evapotranspiration (PET)", "Table / CSV", "IMD / Analysis", "Water lost to air from soil and plants"],
      ["Total runoff", "Single number", "Model / Literature", "Total water running off the land in the basin"],
      ["Groundwater recharge", "Single number", "CGWB / GEC- 2015", "Water added to the ground each year"],
      ["– Recharge from rainfall", "Single number", "CGWB / GEC- 2015", "Recharge from rain each year"],
      ["– Recharge from other sources", "Single number", "CGWB / GEC- 2015", "Recharge from canals, irrigation return and tanks"],
      ["– Net availability & stage of extraction", "Single number", "CGWB / GEC- 2015", "Groundwater available vs used (%)"],
      ["Groundwater depth / water table", "Raster map / Table", "CGWB", "How deep the water is under the ground"],
      ["– Pre-monsoon water level", "Raster map / Table", "CGWB", "Depth to water before monsoon"],
      ["– Post-monsoon water level", "Raster map / Table", "CGWB", "Depth to water after monsoon"],
      ["– Seasonal fluctuation", "Raster map / Table", "CGWB / Analysis", "Rise in water level from monsoon recharge"],
      ["– Groundwater trend", "Raster map", "CGWB", "Whether groundwater is rising or falling"],
      ["– Regional scale groundwater quantification", "Table / Map", "DSS (GWM – Resource Estimation)", "Groundwater resource estimated at basin scale"],
      ["– Suitable pumping location", "Raster map", "DSS (GWM)", "Best places to pump groundwater"],
      ["Aquifer characteristics (porosity, conductivity, storage)", "Table / Report", "TEM / Geophysical", "Properties of the underground water store"],
      ["– Porosity", "Table / Report", "TEM / Geophysical", "Pore space in the aquifer"],
      ["– Hydraulic conductivity", "Table / Report", "TEM / Pumping test", "How easily water moves through the aquifer"],
      ["– Specific yield / storativity", "Table / Report", "Pumping test", "Water the aquifer can store and release"],
      ["– Transmissivity", "Table / Report", "Pumping test", "Water flow through full aquifer thickness"],
      ["Managed Aquifer Recharge (MAR) design", "PDF report / Design", "DSS", "Plan to inject / recharge water into the ground"],
      ["– Injection need assessment", "Map / Table", "DSS (GWM – MAR)", "Where and how much recharge is needed"],
      ["– Water source estimation", "Table / Map", "DSS (GWM – MAR)", "Surface water available for recharge"],
      ["– MAR site suitability", "Raster map", "DSS (GWM – MAR)", "Best sites for recharge structures"],
      ["– Groundwater potential zone (for MAR)", "Raster map", "Analysis", "Where recharge works best"],
      ["Hydrographic cross-section (15 locations)", "Table / CSV", "Survey", "Shape of the channel at fixed points"],
      ["Groundwater level along river bed (20 locations)", "Table / CSV", "Survey", "Groundwater level right next to the river"],
      ["Flood / hydrodynamic simulation", "Model output", "MIKE model", "Water level and discharge simulation"],
      ["– River routing", "Model output", "DSS (RWM – Flood)", "Movement of flood wave down the river"],
      ["e-flow / minimum flow", "Single number / Report", "Analysis", "Minimum flow needed to keep the river alive"],
      ["– Monthly e-flow requirement", "Table / CSV", "Analysis", "Flow needed in each month"],
      ["– Lean-season minimum flow", "Single number", "Analysis", "Lowest safe flow in the dry season"],
      ["Baseflow & river-aquifer interaction", "Raster / Report", "SWAT / CMIP-6", "Gaining and losing stretches of the river"],
      ["– Baseflow estimation", "Table / CSV", "DSS (GWM – River-Aquifer)", "Groundwater contribution to river flow"],
      ["– Effect of climate change", "Table / Report", "DSS (GWM – CMIP-6)", "Future change in baseflow under climate scenarios"],
      ["Water bodies storage (ponds / lakes)", "Table / CSV", "Survey / Satellite", "Area, depth and volume of water bodies"],
      ["– Water spread area", "Table / CSV", "Satellite", "Surface area of each water body"],
      ["– Depth & storage volume", "Table / CSV", "Survey", "How deep and how much water it holds"],
      ["– Seasonal change in storage", "Table / CSV", "Satellite / Analysis", "Storage before and after monsoon"],
      ["– Dynamic storage estimation & forecast", "Table / CSV", "DSS (RWM – Water Bodies)", "Present and forecast storage of water bodies"],
      ["– Reservoir operation", "Table / Report", "DSS (RWM – Water Bodies)", "Release rules for storage structures"],
      ["Possible surface water sources", "Shapefile / Map", "Analysis", "Sources that can feed water to the river"],
      ["Catchment water budgeting", "Report / Table", "DSS", "Overall water available vs needed"],
      ["– Water availability (supply)", "Report / Table", "DSS", "Surface and groundwater available"],
      ["– Water demand", "Report / Table", "DSS", "Water needed by all sectors"],
      ["– Supply–demand gap", "Report / Table", "DSS", "Surplus or deficit in the basin"],
      ["– SWAT catchment water budgeting", "Model output", "SWAT model", "Surface and groundwater balance of the basin"],
    ],
  },
  {
    number: 2,
    key: "nirmal",
    title: "Nirmal Ganga",
    subtitle: "Clean, pollution-free water — river & groundwater quality, sewage, drains, pollution.",
    rows: [
      ["River water quality (BOD, DO, COD, pH, turbidity, TN, TP, coliform)", "Table / CSV", "CPCB / Field", "Health of the river water"],
      ["– BOD", "Table / CSV", "CPCB / Field", "Organic pollution load (mg/L)"],
      ["– DO", "Table / CSV", "CPCB / Field", "Oxygen available for aquatic life (mg/L)"],
      ["– COD", "Table / CSV", "CPCB / Field", "Total chemical pollution load (mg/L)"],
      ["– pH", "Table / CSV", "CPCB / Field", "Acidity or alkalinity of water"],
      ["– Turbidity", "Table / CSV", "CPCB / Field", "Cloudiness of water (NTU)"],
      ["– Total nitrogen (TN)", "Table / CSV", "CPCB / Field", "Nitrogen nutrient level (mg/L)"],
      ["– Total phosphorus (TP)", "Table / CSV", "CPCB / Field", "Phosphorus nutrient level (mg/L)"],
      ["– Total / fecal coliform", "Table / CSV", "CPCB / Field", "Sewage bacteria count (MPN/100 mL)"],
      ["– Water Quality Index (river)", "Raster map", "DSS", "Single combined quality score on a map"],
      ["– Seasonal water-quality comparison", "Table / Map", "DSS", "How quality changes between seasons"],
      ["Groundwater / well quality (DO, ions, pH, TN, TP, coliform)", "Table / CSV", "CGWB / Field", "Health of the well water"],
      ["– DO", "Table / CSV", "CGWB / Field", "Oxygen in well water"],
      ["– Major ions (Ca, Mg, Na, K, Cl, SO₄, HCO₃)", "Table / CSV", "CGWB / Lab", "Dissolved salts in well water"],
      ["– pH", "Table / CSV", "CGWB / Field", "Acidity or alkalinity of well water"],
      ["– Nitrogen / nitrate (TN)", "Table / CSV", "CGWB / Lab", "Nitrogen contamination in wells"],
      ["– Total phosphorus (TP)", "Table / CSV", "CGWB / Lab", "Phosphorus level in wells"],
      ["– Coliform", "Table / CSV", "CGWB / Lab", "Sewage bacteria in wells"],
      ["– Groundwater quality assessment", "Raster map", "DSS (GWM – Resource Estimation)", "Well-water quality mapped across the basin"],
      ["Water-body quality & monitoring", "Table / Map", "DSS (RWM – Water Bodies)", "Quality of ponds and lakes over time"],
      ["Pollution source & vulnerability", "Map / Report", "DSS", "Where pollution enters and how risky it is"],
      ["– Festive-season contamination hotspots", "Map", "DSS", "Places that get polluted during events"],
      ["– Contamination transport", "Model output", "DSS (RWM – Flood)", "How pollution moves down the river"],
      ["Water pollution inventory", "Table / Report", "CPCB", "List of pollution sources and fixes"],
      ["– Point sources (drains, STPs, industries)", "Table / Report", "CPCB", "Pollution entering at fixed outfalls"],
      ["– Non-point sources (agriculture, solid waste, cattle)", "Table / Report", "CPCB / Field", "Diffuse pollution washed in from land"],
      ["Isotope analysis (source & water age)", "Table / Report", "Lab", "Where the water came from and how old it is"],
      ["– Stable isotopes (δ¹⁸O, δ²H)", "Table / Report", "Lab", "Where the water came from"],
      ["– Tritium / water age", "Table / Report", "Lab", "How old the water is"],
      ["Drains discharging into river", "Shapefile / Table", "Jal Nigam", "Drains, plus advice to divert or treat them"],
      ["– Drain location & ID", "Shapefile / Table", "Jal Nigam", "Where each drain meets the river"],
      ["– Drain water quality", "Table / CSV", "Jal Nigam / Field", "Pollution in each drain (BOD, COD, coliform)"],
      ["– Tapped / untapped status", "Table", "Jal Nigam", "Whether the drain goes to an STP"],
      ["STP details (existing plants)", "Table", "Jal Nigam / Ganga Pulse", "Information on sewage treatment plants"],
      ["– Installed capacity (MLD)", "Table", "Jal Nigam", "Design capacity of each plant"],
      ["– Actual inflow / utilisation", "Table", "Jal Nigam / Ganga Pulse", "Sewage actually treated vs capacity"],
      ["– Treatment technology", "Table", "Jal Nigam", "Process used (SBR, ASP, MBBR etc.)"],
      ["– Inlet / outlet quality", "Table / CSV", "Ganga Pulse", "Water quality before and after treatment"],
      ["– STP priority zones", "Map + List", "DSS", "Where new STPs are needed first"],
      ["– STP suitability & technology", "Map + Report", "DSS", "Best new STP sites and the right technology"],
      ["– Sewage infrastructure", "Shapefile / Map", "DSS (Tools)", "Sewer network, pumping stations and STPs"],
      ["– Ganga Pulse STP monitoring & alerts", "Live data / JSON", "Ganga Pulse", "Real-time STP status and warning alerts"],
      ["Sewage generation & characteristics", "Table / Report", "DSS (A1)", "How much sewage and how strong it is"],
      ["– Sewage quantity (MLD)", "Table / Report", "DSS (A1)", "Sewage produced per day"],
      ["– Sewage characteristics (BOD, COD, TSS, nutrients)", "Table / Report", "DSS (A1) / Lab", "Strength of the raw sewage"],
      ["Satellite-based water quality", "Raster map", "Google Earth Engine", "Near-real-time surface water quality"],
      ["– Turbidity / TSS", "Raster map", "Google Earth Engine", "Suspended sediment from satellite"],
      ["– Chlorophyll-a", "Raster map", "Google Earth Engine", "Algae level from satellite"],
      ["Mass events causing water degradation", "Text / Record", "Field", "Events that pollute the river"],
    ],
  },
  {
    number: 3,
    key: "jan",
    title: "Jan Ganga",
    subtitle: "People's participation — population, water demand, public awareness & community.",
    rows: [
      ["Population (rural & urban)", "Table / CSV", "Census / WorldPop", "People living in the basin"],
      ["– Rural population", "Table / CSV", "Census / WorldPop", "People living in villages"],
      ["– Urban population", "Table / CSV", "Census / WorldPop", "People living in towns and cities"],
      ["– Population density", "Raster map / Table", "WorldPop", "People per sq km"],
      ["Population forecast", "Table / CSV", "DSS (A1)", "Estimate of future population"],
      ["– Short-term forecast (2031)", "Table / CSV", "DSS (A1)", "Expected population in the near term"],
      ["– Long-term forecast (2041 / 2051)", "Table / CSV", "DSS (A1)", "Expected population for design horizon"],
      ["Number of gram panchayats", "Single number", "Census", "Count of village councils"],
      ["Water demand (domestic / industrial / agriculture)", "Table / CSV", "CGWB / Remote Sensing", "Water needed by people and sectors"],
      ["– Domestic demand", "Table / CSV", "CGWB / Analysis", "Water for households"],
      ["– Industrial demand", "Table / CSV", "CGWB / Analysis", "Water for industries"],
      ["– Agricultural (irrigation) demand", "Table / CSV", "CGWB / Remote Sensing", "Water for crops"],
      ["– Livestock demand", "Table / CSV", "Census / Analysis", "Water for animals"],
      ["Public participation & awareness plan", "PDF report", "DSS", "How to involve the public"],
      ["– Campaigning tools", "Document", "DSS", "Material for awareness campaigns"],
      ["Community feedback / events record", "Text / Table", "Field", "Local inputs and activities"],
      ["– Community feedback / surveys", "Text / Table", "Field", "Views and inputs from local people"],
      ["– Events / meetings record", "Text / Table", "Field", "Awareness events and meetings held"],
    ],
  },
  {
    number: 4,
    key: "arth",
    title: "Arth Ganga",
    subtitle: "Economic & sustainable use — riverfront, recreation, land, navigation, heritage, crops.",
    rows: [
      ["Riverfront development plan & design", "PDF / Design", "DSS", "Design of the river front"],
      ["– Concept / master plan", "PDF / Design", "DSS", "Overall layout of the riverfront"],
      ["– Detailed design drawings", "PDF / Design", "DSS", "Engineering drawings for construction"],
      ["Land ownership & acquisition cost", "Table / Map", "Revenue dept", "Who owns the land and the cost to acquire it"],
      ["– Land ownership (government / private)", "Table / Map", "Revenue dept", "Who owns each land parcel"],
      ["– Acquisition cost", "Table", "Revenue dept", "Cost to acquire private land"],
      ["Vibrant / recreation zone (pathways, parks, ghats)", "Map / Design", "DSS", "Recreation areas along the river"],
      ["– Pathways / walkways", "Map / Design", "DSS", "Walking and cycling paths along the river"],
      ["– Parks / green spaces", "Map / Design", "DSS", "Open public spaces near the river"],
      ["– Ghats", "Map / Design", "DSS", "Steps and bathing / gathering areas"],
      ["Navigation / transport feasibility", "PDF report", "Study", "Whether the river can be used for transport"],
      ["– Channel depth availability", "Table / Report", "Study / Survey", "Depth available for boats"],
      ["– Seasonal navigability", "Table / Report", "Study", "Months the river can carry boats"],
      ["ASI / ancient heritage sites", "Shapefile / Point", "ASI", "Heritage sites for tourism and protection"],
      ["Crop pattern & area (kharif / rabi)", "Table / CSV", "Survey / Remote Sensing", "Crops grown and their water use"],
      ["– Kharif crops & area", "Table / CSV", "Survey / Remote Sensing", "Monsoon-season crops and area"],
      ["– Rabi crops & area", "Table / CSV", "Survey / Remote Sensing", "Winter-season crops and area"],
      ["– Crop water requirement", "Table / CSV", "Analysis", "Water needed by each crop"],
      ["Cost estimates (STP, greenfield, MAR)", "Table", "DSS", "Tentative project costs"],
      ["– STP cost", "Table", "DSS", "Cost of sewage treatment plants"],
      ["– Greenfield / riverfront cost", "Table", "DSS", "Cost of new riverfront works"],
      ["– MAR cost", "Table", "DSS", "Cost of recharge structures"],
    ],
  },
  {
    number: 5,
    key: "gyan",
    title: "Gyan Ganga",
    subtitle: "Knowledge — reports, models, studies, GIS tools and produced maps.",
    rows: [
      ["Government reports & DPRs", "PDF report", "CPHEEO / IIT / NMCG", "Guideline and project reports"],
      ["– Guidelines / manuals", "PDF report", "CPHEEO / NMCG", "Official design and practice guidelines"],
      ["– Detailed Project Reports (DPRs)", "PDF report", "NMCG / IIT", "Approved project reports"],
      ["Best-practice / compendium reports", "PDF report", "NITI Aayog / TERI", "Reference knowledge"],
      ["SWAT / MIKE / System Dynamics models", "Model output", "IITs", "Scientific models and scenarios"],
      ["– SWAT model", "Model output", "IITs", "Catchment hydrology and water balance"],
      ["– MIKE model", "Model output", "IITs", "River hydraulics and flood simulation"],
      ["– System Dynamics model", "Model output", "IITs", "Policy and scenario analysis"],
      ["– System Dynamics (SHSD) scenarios", "Scenario output / PDF", "DSS", "Sewage-management strategy comparison"],
      ["Maps catalog (all prepared maps)", "Shapefile / Raster", "DSS", "Every GIS map produced in the project"],
      ["Raster operation tool outputs", "Raster", "DSS (E2)", "Slope, flow etc. done inside the DSS"],
      ["– Slope", "Raster", "DSS (E2)", "Steepness of the ground"],
      ["– Flow direction & accumulation", "Raster", "DSS (E2)", "Path and amount of surface flow"],
      ["– Reclassify / raster calculator", "Raster", "DSS (E2)", "Custom calculations on raster layers"],
      ["Vector operation tool outputs", "Shapefile", "DSS (E3)", "Union, clip, buffer done inside the DSS"],
      ["– Union", "Shapefile", "DSS (E3)", "Merge of two vector layers"],
      ["– Clip", "Shapefile", "DSS (E3)", "Layer cut to an area of interest"],
      ["– Buffer", "Shapefile", "DSS (E3)", "Zone around a feature at set distance"],
      ["Watershed delineation output", "GeoJSON / Shapefile", "DSS (E4)", "Catchment and streams for a chosen point"],
      ["– Catchment boundary", "GeoJSON / Shapefile", "DSS (E4)", "Area draining to the chosen point"],
      ["– Stream network", "GeoJSON / Shapefile", "DSS (E4)", "Streams inside the catchment"],
      ["Extract data tool output", "Table / CSV", "DSS (Tools)", "Data extracted for a chosen area"],
      ["Basin delineation (auto)", "GeoJSON", "MGHydro API", "Automatic basin boundary"],
      ["Technical design reports (dredging, tech selection)", "PDF report", "DSS", "Engineering design documents"],
      ["– Dredging design", "PDF report", "DSS", "Plan for desilting the channel"],
      ["– Technology selection", "PDF report", "DSS", "Choice of treatment / engineering technology"],
      ["Sub-surface geophysical survey (paleo-channel)", "Data / Report", "Geophysical survey", "Mapping of the old buried channel"],
    ],
  },
  {
    number: 6,
    key: "jeevant",
    title: "Jeevant Ganga",
    subtitle: "Living river — biodiversity, riparian & floodplain ecosystems, green cover, erosion control.",
    rows: [
      ["Biodiversity inventory", "Table / Report", "Survey", "Species living in and around the river"],
      ["– Flora (aquatic & riparian plants)", "Table / Report", "Survey", "Plant species in and around the river"],
      ["– Fish", "Table / Report", "Survey", "Fish species and abundance"],
      ["– Birds", "Table / Report", "Survey", "Bird species along the river"],
      ["– Macro-invertebrates / benthos", "Table / Report", "Survey", "Small bottom-living animals (water health indicator)"],
      ["Riparian ecosystem (riverbank vegetation)", "Shapefile / Raster", "RS / Survey", "Plant life along the banks"],
      ["– Vegetation type", "Shapefile / Raster", "RS / Survey", "Kinds of plants on the banks"],
      ["– Riparian buffer width", "Shapefile / Table", "RS / Survey", "Width of the vegetated bank strip"],
      ["Floodplain wetlands", "Shapefile", "IndiaWRIS", "Wetlands on the floodplain"],
      ["Floodplain forests & grasslands", "Raster", "Remote Sensing", "Natural vegetation areas"],
      ["– Floodplain forests", "Raster", "Remote Sensing", "Tree-covered floodplain areas"],
      ["– Floodplain grasslands", "Raster", "Remote Sensing", "Grass-covered floodplain areas"],
      ["Active flood plain", "Shapefile", "IndiaWRIS", "Area that floods naturally"],
      ["Bio-diversity islands (location & design)", "Map / Design", "DSS", "Small habitat islands in the channel"],
      ["In-channel nature-based treatment", "Design / Report", "DSS", "Natural water-cleaning features"],
      ["Wildlife habitats / non-urban waterfront", "Map / Plan", "DSS", "Habitats along the river"],
      ["Land-use change (last 20 years)", "Raster map", "Remote Sensing", "How land and vegetation changed over time"],
      ["Barren / vegetative / tree- dense areas", "Raster map", "RS / Planet", "Green-cover mapping"],
      ["– Barren areas", "Raster map", "RS / Planet", "Land with no vegetation"],
      ["– Vegetative areas", "Raster map", "RS / Planet", "Land with shrubs and grass"],
      ["– Tree-dense areas", "Raster map", "RS / Planet", "Land with thick tree cover"],
      ["Erosion control measures (boulders, vegetation)", "Design / Report", "DSS", "Stop soil erosion and hold moisture"],
      ["– Boulder / structural works", "Design / Report", "DSS", "Stone pitching and bank protection"],
      ["– Vegetative measures", "Design / Report", "DSS", "Planting to hold the soil"],
      ["Stabilization ponds", "Shapefile", "Remote Sensing", "Natural treatment ponds"],
      ["3D drone map & bank slope", "3D model / Raster", "Drone survey", "High-resolution 3D of the river and banks"],
      ["– 3D model / orthomosaic", "3D model / Raster", "Drone survey", "High-resolution image and surface model"],
      ["– Bank slope", "Raster", "Drone survey", "Steepness of the river banks"],
    ],
  },
  {
    number: 7,
    key: "other",
    title: "Base / Common Data",
    subtitle: "Foundation GIS layers used across every pillar — not a theme on their own.",
    rows: [
      ["River boundary / course", "Shapefile", "IndiaWRIS / Bhuvan", "Outline and path of the river"],
      ["River basic facts (length, width, depth, urban stretch, paleo)", "Table / Single numbers", "Survey", "Core dimensions of the river"],
      ["Basin / catchment boundary", "Shapefile", "MGHydro", "Area that drains into the river"],
      ["DEM (elevation)", "Raster", "USGS", "Height of the ground across the basin"],
      ["Terrain (slope, aspect, TPI, TWI)", "Raster", "USGS", "Land-shape layers for flow analysis"],
      ["Soil map", "Raster / Shapefile", "FAO", "Soil types in the basin"],
      ["LULC (land use / land cover)", "Raster", "ESRI", "How the land is used or covered"],
      ["Lithology & geomorphology", "Shapefile", "GSI-Bhukosh", "Rock types and landforms"],
      ["Degraded / barren land", "Shapefile / Raster", "Bhuvan", "Degraded areas in the basin"],
      ["Administrative boundaries (district, GP)", "Shapefile / Table", "Census", "Boundaries for planning"],
      ["Roads, railway, facilities", "Shapefile", "OpenStreetMap", "Transport and facility base layer"],
      ["Building footprints", "Shapefile", "Google Building", "Buildings for planning"],
    ],
  },
];

const isDssSource = (source: string): boolean => /\bDSS\b/i.test(source);

const catColor = (key: DatasetCategory) =>
  DATASET_CATEGORIES.find((c) => c.key === key)?.color ?? "#475569";

export const DATA_DICTIONARY_PILLARS: DictionaryPillar[] = RAW_PILLARS.map((p) => {
  let currentParent = "";
  const entries: DictionaryEntry[] = p.rows.map(([parameter, dataType, source, remark], idx) => {
    const isSubParameter = parameter.startsWith("– ");
    const cleanName = isSubParameter ? parameter.slice(2).trim() : parameter.trim();
    if (!isSubParameter) currentParent = cleanName;
    return {
      id: `${p.key}-${idx + 1}`,
      pillarKey: p.key,
      pillarNumber: p.number,
      pillarLabel: p.title,
      parameter,
      cleanName,
      parentParameter: isSubParameter ? currentParent : cleanName,
      isSubParameter,
      dataType,
      source,
      remark,
      origin: isDssSource(source) ? "dss" : "external",
    };
  });
  return {
    number: p.number,
    key: p.key,
    title: p.title,
    subtitle: p.subtitle,
    color: catColor(p.key),
    entries,
  };
});

export const ALL_DICTIONARY_ENTRIES: DictionaryEntry[] = DATA_DICTIONARY_PILLARS.flatMap((p) => p.entries);

export type CriteriaGroup = {
  parent: string;
  items: { value: string; label: string; origin: DataOrigin; dataType: string; source: string }[];
};

/** Structured parameter options for the admin upload classification dropdown. */
export function getDictionaryCriteriaGroups(categoryKey: string): CriteriaGroup[] {
  const pillar = DATA_DICTIONARY_PILLARS.find((p) => p.key === categoryKey);
  if (!pillar) return [];
  const groups: CriteriaGroup[] = [];
  const map = new Map<string, CriteriaGroup>();
  for (const e of pillar.entries) {
    let g = map.get(e.parentParameter);
    if (!g) {
      g = { parent: e.parentParameter, items: [] };
      map.set(e.parentParameter, g);
      groups.push(g);
    }
    g.items.push({
      value: e.isSubParameter ? `${e.parentParameter} — ${e.cleanName}` : e.cleanName,
      label: e.isSubParameter ? `– ${e.cleanName}` : `${e.cleanName} (General)`,
      origin: e.origin,
      dataType: e.dataType,
      source: e.source,
    });
  }
  return groups;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Match an uploaded dataset or GeoServer layer to its official Master Data Dictionary entry, if any. */
export function matchDictionaryEntry(
  categoryKey: string | null | undefined,
  criterion: string | null | undefined,
  title: string,
): DictionaryEntry | null {
  const pool = categoryKey
    ? ALL_DICTIONARY_ENTRIES.filter((e) => e.pillarKey === categoryKey)
    : ALL_DICTIONARY_ENTRIES;
  const haystacks = [criterion, title].filter(Boolean).map((v) => norm(v!));
  if (!haystacks.length) return null;

  for (const h of haystacks) {
    // exact match on cleanName or "parent — sub"
    const exact = pool.find((e) => {
      const cn = norm(e.cleanName);
      const full = norm(`${e.parentParameter} ${e.cleanName}`);
      return h === cn || h === full;
    });
    if (exact) return exact;
  }

  for (const h of haystacks) {
    const partial = pool.find((e) => {
      const cn = norm(e.cleanName);
      return cn.length >= 4 && (h.includes(cn) || cn.includes(h));
    });
    if (partial) return partial;
  }
  return null;
}

/** Category bucket for classifying Data Type strings from the dictionary in UI filters. */
export type DictionaryFormatBucket = "table" | "raster" | "vector" | "report" | "model";

export function dictionaryFormatBucket(dataType: string): DictionaryFormatBucket {
  const t = dataType.toLowerCase();
  if (t.includes("raster") || t.includes("3d model")) return "raster";
  if (t.includes("shapefile") || t.includes("geojson") || t.includes("point")) return "vector";
  if (t.includes("pdf") || t.includes("document") || t.includes("design") || t.includes("text")) return "report";
  if (t.includes("model") || t.includes("scenario") || t.includes("live") || t.includes("json")) return "model";
  return "table";
}

function csvCell(v: string): string {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function buildDictionaryCsv(entries: DictionaryEntry[] = ALL_DICTIONARY_ENTRIES): string {
  const header = ["Pillar No", "Pillar", "Parameter / Data", "Parent Group", "Data Type", "Source", "Data Origin", "Remark"];
  const lines = [header.map(csvCell).join(",")];
  for (const e of entries) {
    lines.push(
      [
        String(e.pillarNumber),
        e.pillarLabel,
        e.parameter,
        e.parentParameter,
        e.dataType,
        e.source,
        e.origin === "dss" ? "SLCR DSS Calculated" : "Collected / External",
        e.remark,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return `\uFEFF${lines.join("\r\n")}`;
}
