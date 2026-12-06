"""Schema-only export must exclude arbitrary keys, numbers and raw text."""
import json
from summarize_nav_log import summarize

event = {'intersection': {'description': {'elements': [{'text': 'PRIVATE STREET'}]},
                          'formattedDistance': {'distance': '990001', 'unit': 'METER'},
                          'timeToDestination': 990002, 'PRIVATE_KEY': 'PRIVATE_VALUE'}}
records = ['t nav: events = ' + json.dumps({'viewContent': [{'eventsInView': [event]}]}),
           't nav: carplay projectedGuidanceActive = true', 't nav: carplay projectedGuidanceActive = false',
           't nav: guidance guidingProvider = "PRIVATE_PROVIDER"', 't nav: events = {"private":',
           't nav: phone connected, waiting for the provider', 't nav: phone available',
           't nav: events error: PRIVATE_ERROR', 't nav: phone unexpectedField = "PRIVATE_OTHER"']
report = summarize(records)
output = json.dumps(report)
assert 'PRIVATE' not in output and '99000' not in output and 'unexpectedField' not in output
assert report['observed_states'] == {'carplay.projectedGuidanceActive': [False, True]}
assert report['field_types']['events.viewContent[].eventsInView[].intersection.timeToDestination'] == ['number']
assert report['maneuver_distance_units'] == ['METER'] and report['unreadable_records'] == 1
assert report['availability'] == {'phone': ['available', 'waiting']}
assert report['query_errors'] == ['GuidanceEventList.queryContent']
extra = summarize([
    't nav: guidance guidingProvider = 1', 't nav: guidance guidingProvider = true',
    't nav: events = {"viewContent":[{"eventsInView":[{"branch":{"formattedDistance":{"unit":3}}},'
    '{"alongMainRoad":{"formattedDistance":{"unit":"FEET"}}},{"laneChange":{"formattedDistance":{"unit":false}}}]}]}'])
assert extra['observed_states'] == {'guidance.guidingProvider': ['CAR_PLAY']}
assert extra['maneuver_distance_units'] == ['FEET', 'MILE_US']
print('PASS schema-only navigation export')
