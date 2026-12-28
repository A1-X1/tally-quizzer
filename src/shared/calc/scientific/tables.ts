// The constants and unit conversions behind CONST and CONV.

/** [shown in the list, the value typed into the working] */
export const CONSTANTS: { title: string; items: [string, number][] }[] = [
  {
    title: 'Universal',
    items: [['h', 6.62607015e-34], ['ħ', 1.054571817e-34], ['c (speed of light)', 299792458], ['ε₀', 8.8541878128e-12], ['μ₀', 1.25663706212e-6], ['Z₀', 376.730313668], ['G', 6.6743e-11], ['Planck length', 1.616255e-35], ['Planck time', 5.391247e-44]]
  },
  {
    title: 'Electromagnetic',
    items: [['e (electron charge)', 1.602176634e-19], ['Φ₀', 2.067833848e-15], ['G₀', 7.748091729e-5], ['Josephson', 4.835978484e14], ['von Klitzing', 25812.80745]]
  },
  {
    title: 'Atomic and nuclear',
    items: [['mass of proton', 1.67262192369e-27], ['mass of neutron', 1.67492749804e-27], ['mass of electron', 9.1093837015e-31], ['mass of muon', 1.883531627e-28], ['a₀ (Bohr radius)', 5.29177210903e-11], ['α', 7.2973525693e-3], ['electron radius', 2.8179403262e-15], ['Rydberg', 10973731.56816]]
  },
  {
    title: 'Physics and chemistry',
    items: [['u (atomic mass)', 1.6605390666e-27], ['Faraday', 96485.33212], ['Avogadro', 6.02214076e23], ['Boltzmann k', 1.380649e-23], ['molar volume', 0.022710954641], ['R (gas)', 8.314462618], ['σ (Stefan)', 5.670374419e-8]]
  },
  {
    title: 'Adopted values',
    items: [['g (gravity)', 9.80665], ['atmosphere', 101325], ['0 °C in kelvin', 273.15]]
  }
]

/** [shown in the list, what is done to the working, in editor shorthand] */
export const CONVERSIONS: { title: string; items: [string, string][] }[] = [
  { title: 'Length', items: [['in ▸ cm', '×2.54'], ['cm ▸ in', '÷2.54'], ['ft ▸ m', '×0.3048'], ['m ▸ ft', '÷0.3048'], ['mile ▸ km', '×1.609344'], ['km ▸ mile', '÷1.609344'], ['n mile ▸ m', '×1852'], ['m ▸ n mile', '÷1852']] },
  { title: 'Area and volume', items: [['acre ▸ m²', '×4046.856422'], ['m² ▸ acre', '÷4046.856422'], ['gal (UK) ▸ L', '×4.54609'], ['L ▸ gal (UK)', '÷4.54609'], ['gal (US) ▸ L', '×3.785411784'], ['L ▸ gal (US)', '÷3.785411784']] },
  { title: 'Mass', items: [['oz ▸ g', '×28.34952312'], ['g ▸ oz', '÷28.34952312'], ['lb ▸ kg', '×0.45359237'], ['kg ▸ lb', '÷0.45359237']] },
  { title: 'Speed', items: [['km/h ▸ m/s', '÷3.6'], ['m/s ▸ km/h', '×3.6']] },
  { title: 'Temperature', items: [['°F ▸ °C', '-32)×5÷9'], ['°C ▸ °F', '×9÷5+32']] },
  { title: 'Pressure and energy', items: [['atm ▸ Pa', '×101325'], ['Pa ▸ atm', '÷101325'], ['mmHg ▸ Pa', '×133.3224'], ['Pa ▸ mmHg', '÷133.3224'], ['cal ▸ J', '×4.1858'], ['J ▸ cal', '÷4.1858'], ['hp ▸ kW', '×0.745699872'], ['kW ▸ hp', '÷0.745699872']] }
]

export const ENGINEER_SYMBOLS: [string, string][] = [
  ['m', 'neg 3'], ['μ', 'neg 6'], ['n', 'neg 9'], ['p', 'neg 12'], ['f', 'neg 15'], ['k', '3'], ['M', '6'], ['G', '9'], ['T', '12']
]
