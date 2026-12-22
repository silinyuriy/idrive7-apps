// SPDX-License-Identifier: GPL-3.0-only
'use strict';
// Subset of Hyperionism 0.9.29 read-only attributes and scaling factors.
module.exports = {
  "allow": {
    "de.bmw.infotainment.vehicle.CDS": {
      "inst": "1",
      "attrs": {
        "statusEngineSpeed2": "rs",
        "statusEngineTemperature": "rs",
        "statusBattery2": "rs"
      }
    },
    "de.bmw.infotainment.vehicle.Vehicle2": {
      "inst": "1",
      "attrs": {
        "statusCarSpeed2": "rs",
        "highVoltageStorageInfoToExternal": "s",
        "statusVehicleMass": "rs"
      }
    },
    "de.bmw.infotainment.vehicle.CDS2": {
      "inst": "1",
      "attrs": {
        "statusLongitudinalAccelerationMassCenter": "rs",
        "statusLateralAccelerationMassCenter": "rs",
        "statusInjectionVolume": "rs"
      }
    },
    "de.bmw.infrastructure.VehicleInformation": {
      "inst": "1",
      "attrs": {
        "statusGearboxDrive": "s",
        "DataPowerTrain2": "s"
      }
    },
    "de.bmw.infotainment.misc.MDrive": {
      "inst": "1",
      "attrs": {
        "dataDisplayGearbox": "s"
      }
    },
    "de.bmw.infotainment.drivingexcitement.FES": {
      "inst": "1",
      "attrs": {
        "statusFESVehicleDynamicSwitchHMI": "rs",
        "statusSwitchDriveDynamicSport2": "rs",
        "statusActualValueTorque2": "rs"
      }
    },
    "de.bmw.infotainment.drivingexcitement.Efficiencytainment2": {
      "inst": "1",
      "attrs": {
        "statusBatteryTemperature": "rs",
        "statusPowerRelativHybrid": "rs",
        "statusChargeOfBatteryHybrid": "rs",
        "statusOperatingModeHybrid": "rs"
      }
    },
    "de.bmw.infotainment.lsc.LSCDataSink": {
      "inst": "1",
      "attrs": {
        "statusHighVoltageStorage": "s"
      }
    },
    "de.bmw.infrastructure.analytics.BasicDataSet": {
      "inst": "1",
      "attrs": {
        "basicDataSet": "s"
      }
    },
    "de.bmw.infotainment.vehicle.Vehicle": {
      "inst": "1",
      "attrs": {
        "statusNewCurrentUnitsStatusExt": "rs",
        "chargingStatus2": "rs",
        "displayChargingCurrentLimit2": "rs",
        "lastStateCallCharging": "s"
      }
    },
    "de.bmw.infotainment.vehicle.Charging": {
      "inst": "1",
      "attrs": {
        "statusChargingCable": "rs",
        "displayChargingStatus": "s",
        "lastStateCallCharging": "s"
      }
    },
    "de.bmw.infrastructure.EnvironmentalInformation": {
      "inst": "1",
      "attrs": {
        "ExteriorTemperature": "s",
        "UnitBN2020": "rs"
      }
    },
    "de.bmw.body.DoorsWindowsRoofMirrors": {
      "inst": "1",
      "attrs": { "CentralLockingSystemAndPanelStatus": "rs" }
    },
    "de.bmw.infrastructure.VehicleCondition": {
      "inst": "1",
      "attrs": { "VehicleCondition": "rs", "vehicleConditionNoCrc": "rs" }
    },
    "de.bmw.infotainment.KombiIF": {
      "inst": "1",
      "attrs": {
        "statusConfigurationKombi5": "rs",
        "statusRangeTankStatus": "rs",
        "displayRangeElectricVehicle": "rs",
        "statusBordcomputerAverage": "rs",
        "statusBordcomputerTravelData": "rs",
        "statusBordcomputerElectricData": "rs",
        "statusConsumptionAverageElectricVehicle": "rs",
        "statusKombiSelection": "rs",
        "statusShowTimeDate": "rs",
        "timeDateUTC": "rs"
      }
    },
    "de.bmw.infotainment.connectivity.telephony.ConnectivityAggregator": {
      "inst": "1",
      "attrs": {
        "aggregatedCallState": "rs"
      }
    },
    "de.bmw.body.Light": {
      "inst": "1",
      "attrs": {
        "StatusFunctionsIndicators": "s",
        "IndicatorSteeringColumn": "s",
        "IndicatorSteeringColumnComplete": "s"
      }
    },
    "de.bmw.infotainment.vehicle.TPMS": {
      "inst": "1",
      "attrs": {
        "statusTyrePressure": "rs",
        "statusTyreTemperature": "rs",
        "statusTargetTyrePressure": "rs"
      }
    },
    "de.bmw.chassis.VehicleStabilizationManagement": {
      "inst": "1",
      "attrs": {
        "StabilizationManagement": "s"
      }
    },
    "de.bmw.powertrain.AcceleratorPedal": {
      "inst": "1",
      "attrs": {
        "AngleAcceleratorPedal": "s"
      }
    },
    "de.bmw.infotainment.resetlogic.ResetLogic3": {
      "inst": "1",
      "attrs": {
        "bcDataAll": "rs"
      }
    },
    "de.bmw.infotainment.resetlogic.ResetLogic": {
      "inst": "1",
      "attrs": {
        "bcDataAll": "rs",
        "averageConsumption": "rs"
      }
    },
    "de.bmw.infotainment.ConsumptionHistory3": {
      "inst": "1",
      "attrs": {
        "resetOption": "rs"
      }
    },
    "de.bmw.infotainment.drivingexcitement.Efficiencytainment": {
      "inst": "1",
      "attrs": {
        "statusReasonPowerUpCombustionEngine": "rs"
      }
    },
    "de.bmw.infotainment.climate.Climate2": {
      "inst": "1",
      "attrs": {
        "statusTemperatureInside": "rs",
        "statusACFront": "rs",
        "statusACFrontFunctions": "rs",
        "statusAirConditionDRStatus": "rs",
        "statusActualValuePowerACCompressor": "rs"
      }
    },
    "de.bmw.infotainment.climate.climatemaster.ClimateMaster": {
      "inst": "1",
      "attrs": {
        "statusClimateSystemOn": "rs",
        "statusAirCondAC": "rs",
        "statusAirCondMaxAC": "rs",
        "statusTemperature": "rs"
      }
    },
    "de.bmw.infotainment.hmi.hmimediastate.HmiMediaState": {
      "inst": "HMI_CID",
      "attrs": {
        "playerMetadata": "rs",
        "mainMenuMetadata": "rs",
        "trackProgress": "rs",
        "coverArt": "rs"
      }
    },
    "de.bmw.infotainment.entertainment.mediaplayer.MediaPlayer": {
      "inst": "CarPlayMedia",
      "attrs": {
        "currentItemMetadata": "rs",
        "currentItemTime": "rs",
        "playerState": "rs"
      }
    }
  },
  "scaling": {
    "rpm": {
      "factor": 0.25,
      "offset": 0,
      "invalid": 65535
    },
    "speed": {
      "factor": 0.015625,
      "offset": 0,
      "invalid": 65535
    },
    "accel": {
      "factor": 0.002,
      "offset": -65,
      "invalid": 65535
    },
    "temp": {
      "factor": 1,
      "offset": -48,
      "invalid": 255
    },
    "boost": {
      "factor": 0.01,
      "offset": 0,
      "invalid": 255
    },
    "batteryTemp": {
      "factor": 1,
      "offset": -50,
      "invalid": 255
    },
    "ambient": {
      "factor": 0.5,
      "offset": -40,
      "invalid": 255
    },
    "cabin": {
      "factor": 0.5,
      "offset": -40,
      "invalid": 255
    },
    "pedal": {
      "factor": 0.025,
      "offset": 0,
      "invalid": 65535
    },
    "torque": {
      "factor": 0.5,
      "offset": -1023.5,
      "invalidFrom": 4095
    }
  }
};
