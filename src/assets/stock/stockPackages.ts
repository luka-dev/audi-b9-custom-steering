// Single blank Master B9 ZDC 7102 boilerplate, ODX template, FRF keystream, ODIS-E ZIP shells,
// and OEM RS5 (0848) XOR delta stored as raw binary files alongside this module.
import getFrfKeyBytes from './frf_key.bin?bytes';
import getMasterOdxTemplateBytes from './master_7102_template.odx?bytes';
import getMasterBase7102Bytes from './master_base_7102.bin?bytes';
import getOdisPkgStandard0842Bytes from './odis_pkg_standard_0842.zip?bytes';
import getOdisPkgRs50888Bytes from './odis_pkg_rs5_0888.zip?bytes';
import getOemXorRs50848Bytes from './oem_xor_rs5_0848.bin?bytes';

export interface StockProfileAsset {
  id: string;
  label: string;
  datasetVer: string;
  fwTarget: string;
  description: string;
}

export const MASTER_PROFILE: StockProfileAsset = {
  id: 'a5_0853',
  label: 'Audi A4 / S4 / A5 / S5 Stock',
  datasetVer: '0853',
  fwTarget: 'X0411',
  description: 'Blank Master B9 ZF EPS 7102 boilerplate (A4/S4/A5/S5/RS4/RS5 0410/0411).',
};

export {
  getFrfKeyBytes,
  getMasterOdxTemplateBytes,
  getMasterBase7102Bytes,
  getOdisPkgStandard0842Bytes,
  getOdisPkgRs50888Bytes,
  getOemXorRs50848Bytes,
};
