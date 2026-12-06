#!/usr/bin/env python3
"""Summarize an existing Redline navigation log locally without copying route contents."""
import argparse
import json
import re
from collections import defaultdict
from pathlib import Path

FIELDS = {
    'guidance': {'guidanceState', 'guidingProvider', 'conclusiveDart', 'currentLaneGuiding'},
    'phone': {'currentLaneGuiding'},
    'carplay': {'projectedGuidanceActive', 'projectedGuidanceMetadataAvailable'},
    'androidauto': {'projectedGuidanceActive'},
}
METRICS = {'timeToDestination', 'distanceToDestination', 'remainingTime', 'travelTime',
           'arrivalTime', 'estimatedArrivalTime', 'remainingDistance'}
# A closed vocabulary prevents custom field names, street text and identifiers
# from entering a report. Unknown containers do not establish route semantics.
KNOWN = METRICS | {'viewContent', 'eventsInView', 'maneuver', 'intersection', 'roundabout',
                   'branch', 'roadBranch', 'destinationManeuver', 'vehicleTransportation', 'laneChange', 'alongMainRoad',
                   'branchType', 'changeSide', 'mainRoadDirection', 'driveDirection', 'exitNumber', 'exitAngle',
                   'description', 'elements', 'text', 'direction', 'formattedDistance',
                   'distance', 'unit', 'rows', 'lanes', 'directionToFollow', 'directionsToFollow'}
DISTANCE_ENUM = ('NONE', 'KM', 'MILE_UK', 'MILE_US', 'METER', 'YARD', 'FEET')
UNITS = set(DISTANCE_ENUM) | {'KILOMETER', 'MILE', 'FOOT'}
PROVIDERS = ('NONE', 'CAR_PLAY', 'ANDROID_AUTO', 'CAR_LIFE', 'OTHER')
LINE = re.compile(r'^\S+ nav: (.*)$')
VALUE = re.compile(r'^(?:(events)|([a-z]+) ([A-Za-z]+)) = (.+)$')
TYPES = {type(None): 'null', bool: 'boolean', int: 'number', float: 'number', str: 'string',
         list: 'array', dict: 'object'}


def summarize(lines):
    observed, values, units, errors = defaultdict(set), defaultdict(set), set(), set()
    availability = defaultdict(set)
    unreadable = 0

    def walk(value, key, depth):
        observed[key].add(TYPES[type(value)])
        if depth >= 12:
            return
        if isinstance(value, list):
            for item in value:
                walk(item, key + '[]', depth + 1)
        elif isinstance(value, dict):
            for name in KNOWN.intersection(value):
                child = value[name]
                if key.endswith('.formattedDistance') and name == 'unit':
                    if type(child) is int and 0 <= child < len(DISTANCE_ENUM):
                        units.add(DISTANCE_ENUM[child])
                    elif isinstance(child, str) and child in UNITS:
                        units.add(child)
                walk(child, key + '.' + name, depth + 1)

    for line in lines:
        if len(line) > 32768:
            unreadable += 1
            continue
        match = LINE.match(line)
        if not match:
            continue
        body = match[1]
        origin, _, message = body.partition(' ')
        if origin in FIELDS or origin == 'events':
            states = {'available': 'available', 'not available': 'unavailable', 'connected': 'connected',
                      'connected, available': 'available', 'connected, waiting for the provider': 'waiting'}
            if message in states:
                availability[origin].add(states[message])
            if origin in FIELDS and message.startswith(('not here:', 'error:')):
                errors.add(origin)
        if body.startswith('events error:'):
            errors.add('GuidanceEventList.queryContent')
        record = VALUE.fullmatch(body)
        if not record:
            continue
        event, src, field, raw = record.groups()
        if not event and field not in FIELDS.get(src, set()):
            continue
        try:
            value = json.loads(raw)
        except (ValueError, RecursionError):
            unreadable += 1
            continue
        key = 'events' if event else src + '.' + field
        walk(value, key, 0)
        if field in ('projectedGuidanceActive', 'projectedGuidanceMetadataAvailable') and type(value) is bool:
            values[key].add(value)
        if field == 'guidingProvider':
            if type(value) is int and 0 <= value < len(PROVIDERS):
                values[key].add(PROVIDERS[value])
            elif isinstance(value, str) and (value in PROVIDERS or value == 'BMW'):
                values[key].add(value)

    return {'field_types': {k: sorted(v) for k, v in sorted(observed.items())},
            'availability': {k: sorted(v) for k, v in sorted(availability.items())},
            'observed_states': {k: sorted(v) for k, v in sorted(values.items())},
            'maneuver_distance_units': sorted(units), 'query_errors': sorted(errors),
            'unreadable_records': unreadable}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('log', type=Path)
    args = parser.parse_args()
    with args.log.open(encoding='utf-8', errors='replace') as stream:
        print(json.dumps(summarize(stream), ensure_ascii=False, indent=2))
