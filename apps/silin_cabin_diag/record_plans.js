'use strict';
// Reviewed fields only. SET candidates from complete G30 QR f3467a03b5211b3d; route states from Redline and G30 QR c5839d80269ae425; palette from c47858bec3c20154.
module.exports={
  "set": [
    {
      "tag": "wheel",
      "iface": "de.bmw.infotainment.controlelements.SteeringWheelPushButton",
      "instance": "1",
      "fields": [
        "operationSteerWheelFAV",
        "operationSteerWheelFC",
        "statusRotaryPress",
        "statusSearchSwitch1",
        "statusSpecialFunctionButton",
        "statusSpecialFunctionButton2"
      ]
    }
  ],
  "cluster": [
    {
      "tag": "guidance",
      "iface": "de.bmw.infotainment.navigation.guiding.Guidance",
      "instance": "Main_Instance",
      "fields": [
        "guidanceState",
        "guidingProvider",
        "junction3dViewInKombiEnabled",
        "visualizationInKombiNonNaviEnabled"
      ]
    },
    {
      "tag": "carplay",
      "iface": "de.bmw.infotainment.a4a.carplay.CarPlayManager",
      "instance": "CarPlayManagerInst1",
      "fields": [
        "projectedGuidanceActive",
        "projectedGuidanceMetadataAvailable"
      ]
    },
    {
      "tag": "kombi",
      "iface": "de.bmw.infotainment.KombiIF",
      "instance": "1",
      "fields": [
        "statusConfigurationKombi5"
      ]
    }
  ],
  "palette": [
    {
      "tag": "ambient",
      "iface": "de.bmw.infotainment.misc.ComfortFunctionIuK",
      "instance": "1",
      "fields": [
        "statusAmbientLightInteriorColour",
        "statusAmbientLightInteriorUserSetting"
      ]
    }
  ]
};
