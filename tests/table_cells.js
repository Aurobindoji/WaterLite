/* What people write in the headings and cells of a pipe table, and what it means. Used by the import tests of both apps.
   [heading of the length, heading of the diameter, length, diameter, length in m, diameter in mm]; null = told, and not taken. */
module.exports = [
  ['Length (m)', 'Dia (mm)', '100', '160', 100, 160], ['Length', 'Diameter', '100', '160', 100, 160], ['L (m)', 'D (mm)', '100', '160', 100, 160],
  // "in" is a word here, not inches
  ['Length in m', 'Dia in mm', '100', '160', 100, 160], ['Length in metres', 'Diameter in mm', '100', '160', 100, 160], ['Length (m)', 'Size in mm', '100', '160', 100, 160], ['Length in km', 'Dia in inch', '0.1', '6', 100, 152.4],
  ['Length (m)', 'Dia (in)', '100', '6', 100, 152.4], ['Length (m)', 'Dia in', '100', '6', 100, 152.4], ['Length (ft)', 'Dia (cm)', '1000', '16', 304.8, 160], ['length_km', 'dia_mm', '0.1', '160', 100, 160], ['LengthKM', 'DiaMM', '0.1', '160', 100, 160],
  ['Length (Mtr.)', 'Dia. (M.M.)', '100', '160', 100, 160], ['Length (RMT)', 'Dia (mm.)', '100', '160', 100, 160], ['लंबाई (मी.)', 'व्यास (मि.मी.)', '100', '160', 100, 160], ['लंबाई (किमी)', 'व्यास (इंच)', '0.1', '6', 100, 152.4],
  // The unit of the heading counts; metres are only guessed where there is none
  ['Length (m)', 'Dia (m)', '100', '0.11', 100, 110], ['Length (m)', 'Dia (m)', '100', '3', 100, 3000], ['Length', 'Dia', '100', '0.16', 100, 160], ['Length (m)', 'Dia (mm)', '100', '2', 100, null], ['Length (m)', 'Dia (mm)', '100', '0.16', 100, null],
  // A unit beside the number goes before that of the heading
  ['Length (m)', 'Dia (mm)', '0.1 km', '0.16 m', 100, 160], ['Length (m)', 'Dia (m)', '100 m', '160 mm', 100, 160], ['Length (m)', 'Dia (mm)', '100m', '6"', 100, 152.4],
  // Numbers as they are written
  ['Length (m)', 'Dia (mm)', '1,200.5', '160 mm', 1200.5, 160], ['Length (m)', 'Dia (mm)', '1,00,000', '160mm OD', 100000, 160], ['Length (m)', 'Dia (mm)', '1.2E+02', 'DN 200', 120, 200], ['Length (m)', 'Dia (mm)', '100', '160 PN6', 100, 160], ['Length (m)', 'Dia (mm)', '100', '\u00d8160', 100, 160],
  ['Length (m)', 'Dia (mm)', '100', 'HDPE 160 PN 6', 100, 160], ['Length (m)', 'Dia (mm)', '100*', '160 x 6.2', 100, 160], ['Length (m)', 'Dia (mm)', '100 (approx.)', '160.', 100, 160], ['Length (m)', 'Dia (mm)', '१००', '१६०', 100, 160], ['Length (m)', 'Dia (mm)', '100', 'DN-200', 100, 200],
  // Half a number is no number
  ['Length (m)', 'Dia (mm)', '100', '\u2212250', 100, null], ['Length (m)', 'Dia (mm)', '100', '\u2013250', 100, null], ['Length (m)', 'Dia (mm)', '100', '-250', 100, null], ['Length (m)', 'Dia (mm)', '1O0', '16O', null, null], ['Length (m)', 'Dia (mm)', '12,5', '160/200', null, null],
  ['Length (m)', 'Dia (mm)', '100-200', '160 - 200', null, null], ['Length (m)', 'Dia (mm)', '100 + 20', '160 to 200', null, null], ['Length (m)', 'Dia (mm)', '100 200', '2 x 160', null, null], ['Length (m)', 'Dia (mm)', 'P-12', 'PE100 160', null, null], ['Length (m)', 'Dia (mm)', '1.2.3', '160 or 200', null, null],
  // A sign behind a word is a sign; the dash of a name or of ":-" is none
  ['Length (m)', 'Dia (mm)', '100', 'Dia = \u2212250 mm', 100, null], ['Length (m)', 'Dia (mm)', '100', 'Dia: -250 mm', 100, null], ['Length (m)', 'Dia (mm)', '100', 'Dia:-  -250', 100, null], ['Length (m)', 'Dia (mm)', '100', 'Dia=-250', 100, null],
  ['Length (m)', 'Dia (mm)', '100', 'Dia -250', 100, null], ['Length (m)', 'Dia (mm)', '100', 'DN -250', 100, null], ['Length (m)', 'Dia (mm)', '100', 'DN--250', 100, null], ['Length (m)', 'Dia (mm)', '100', 'DN\u2212250', 100, null],
  ['Length (m)', 'Dia (mm)', '100', 'OD = -250', 100, null], ['Length (m)', 'Dia (mm)', '100', 'approx. -250', 100, null], ['Length (m)', 'Dia (mm)', '100', '~ -250', 100, null], ['Length (m)', 'Dia (mm)', '100', '\u00d8-250', 100, null],
  ['Length (m)', 'Dia (mm)', '100', '\u0932\u0917\u092d\u0917 \u2212\u0968\u096b\u0966 \u092e\u093f\u092e\u0940', 100, null], ['Length (m)', 'Dia (mm)', '100', 'DN-250', 100, 250], ['Length (m)', 'Dia (mm)', '100', 'PVC-160', 100, 160], ['Length (m)', 'Dia (mm)', '100', 'DN - 250', 100, 250], ['Length (m)', 'Dia (mm)', '100', 'Dia- 250 mm', 100, 250], ['Length (m)', 'Dia (mm)', '100', 'Dia- -250', 100, null],
  ['Length (m)', 'Dia (mm)', '100', 'Dia - 250 mm', 100, 250], ['Length (m)', 'Dia (mm)', '100', 'Dia \u2013 250 mm', 100, 250], ['Length (m)', 'Dia (mm)', '100', 'Dia:- 250 mm', 100, 250], ['Length (m)', 'Dia (mm)', '100', 'Dia:-250 mm', 100, null],
  ['Length (m)', 'Dia (mm)', '100', 'Dia = 250', 100, 250], ['Length (m)', 'Dia (mm)', '100', 'OD: 160 mm', 100, 160], ['Length (m)', 'Dia (mm)', '100', 'HDPE - OD 160', 100, 160]
];
