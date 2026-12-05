"""Regression cases for full diagnostic clauses and explicitly named ECUs."""
import unittest

import diagnostic_network_ru as network
from build_diagnostic_ru import clause_table, check_polarity, check_side, subject_condition, whole_message


class DiagnosticRules(unittest.TestCase):
    def test_network_conditions_and_roles(self):
        for en, ru in [('missing', 'отсутствует'), ('outdated', 'устарело'),
                       ('timeout', 'истекло время ожидания'), ('wrong checksum', 'ошибка контрольной суммы')]:
            source = f'Message (0x003A) {en}, sender: DSC, TRSVC as receiver'
            self.assertEqual(network.translate(network.parse(source), {}, {}),
                             'Сообщение (0x003A): ' + ru + ', получатель TRSVC, отправитель DSC')
        parsed = network.parse('Invalid signal (0x0012), recipient is DME 2, transmitter DSC/BDC')
        self.assertEqual(network.translate(parsed, {}, {}),
                         'Сигнал (0x0012): недействителен, получатель DME 2, отправитель DSC/BDC')

    def test_no_guessing(self):
        for source in ('Message (0x006) not missing, sender DSC', 'Message (0x006) missing, maybe DSC',
                       'Message (0x006) absent, sender DSC, sender BDC', 'Message (0x006) missing'):
            self.assertIsNone(network.parse(source))
        self.assertIsNone(network.translate(network.parse('Message (unknown) absent, sender DSC'), {}, {}))
        self.assertFalse(network.compatible_subject('left door, 0x7', 'правая дверь, 0x7'))
        self.assertFalse(network.compatible_subject('KOMBI state, 0x7', 'состояние DSC, 0x7'))
        self.assertFalse(network.compatible_subject('temperature 2', 'температура 3'))

    def test_endpoint_repair(self):
        s = 'Message (0x001) missing, receiver TRSVC, transmitter DSC/BDC'
        target = 'Сообщение (0x001) отсутствует, получатель TRSVC, передатчик PMA'
        self.assertEqual(network.correct_endpoints(s, target), target.replace('передатчик PMA', 'передатчик DSC/BDC'))
        self.assertIsNone(network.correct_endpoints(s, target.replace('PMA', 'BDC / DSC')))
        self.assertIsNone(network.correct_endpoints(s, target.replace('PMA', 'PMA (резерв)')))
        self.assertIsNone(network.correct_endpoints(s, target.replace('PMA', 'PMA или другой блок')))

    def test_component_conditions(self):
        subjects = clause_table('diagnostic-subjects.ru.tsv')
        conditions = clause_table('diagnostic-conditions.ru.tsv')
        def translate(s):
            return subject_condition(s, subjects, conditions)
        prefix = 'DME 2: Knock sensor 01: '
        self.assertEqual(translate(prefix + 'Short to B+'), 'DME 2: датчик детонации 01: короткое замыкание на B+')
        self.assertEqual(translate(prefix + 'Short to ground'), 'DME 2: датчик детонации 01: короткое замыкание на массу')
        self.assertEqual(translate('DSC, servomotor M03: Circuit open'), 'DSC, сервопривод M03: обрыв цепи')
        for s in (prefix + 'Not short to B+', prefix + 'Lower threshold value surpassed',
                  'New ECU: Knock sensor 1: Circuit open', 'SME, unknown regulator: Circuit open',
                  'KLE: Certificates (type {0}) unavailable', 'Aerial: Fault in AC diagnosis'):
            self.assertIsNone(translate(s))

    def test_complete_engine_and_bus_messages(self):
        messages = clause_table('diagnostic-messages.ru.tsv')
        self.assertEqual(whole_message('DME 2: Misfire detected, cylinder 06', messages),
                         'DME 2: Обнаружены пропуски воспламенения в цилиндре 06')
        self.assertEqual(whole_message('Message (pairing CAN, ID: 0x00AF) checksum fault', messages),
                         'Ошибка контрольной суммы сообщения (сопряжение CAN, ID: 0x00AF)')
        self.assertIsNone(whole_message('DME 2: Misfire not detected, cylinder 06', messages))

    def test_explicit_sides(self):
        with self.assertRaises(ValueError):
            check_side('Rear right door', 'Задняя левая дверь')
        check_side('Left and right sensors', 'Правый и левый датчики')
        check_side('Left switch', 'Управление левым переключателем')

    def test_polarity(self):
        for en, ru in [('A: short to B+', 'А: КЗ на массу'), ('A: short to earth', 'А: короткое замыкание на плюс')]:
            with self.assertRaises(ValueError):
                check_polarity(en, ru)
        check_polarity('A: short to earth', 'А: КЗ на массу')
        check_polarity('A: short to ground or B+', 'А: короткое замыкание на массу или B+')


if __name__ == '__main__':
    unittest.main()
