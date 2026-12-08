'use strict';
// Reviewed static read-only fields; additional candidates remain metadata only.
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
        "visualizationInKombiNonNaviEnabled",
        "junction3dViewInKombiEnabled"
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
        "statusConfigurationKombi5",
        "statusHUDSelection"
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
