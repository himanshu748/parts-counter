import csv
import io
import sys
from datetime import date, timedelta
from pathlib import Path
from zipfile import ZipFile


weeks = ('2014-04-15', '2014-04-22', '2014-05-01', '2014-05-08')
columns = ('start_date', 'start_station_code', 'end_date', 'end_station_code')


def extract(archive, start, directory):
    end = (date.fromisoformat(start) + timedelta(days=7)).isoformat()
    filename = 'week-bixi.csv' if start == weeks[0] else f'week-bixi-{start}.csv'
    source = f'BixiMontrealRentals2014/OD_{start[:7]}.csv'
    with (
        io.TextIOWrapper(archive.open(source), encoding='utf-8', newline='') as data,
        (directory / filename).open('w', encoding='utf-8', newline='') as file,
    ):
        writer = csv.writer(file, lineterminator='\n')
        writer.writerow(('source_row', *columns))
        for line, row in enumerate(csv.DictReader(data), start=2):
            day, time = row['start_date'].split()
            if start <= day < end and time < '06:00' and row['start_station_code'] == '6214':
                writer.writerow((line, *(row[column] for column in columns)))


if __name__ == '__main__':
    with ZipFile(sys.argv[1]) as archive:
        for start in weeks:
            extract(archive, start, Path(__file__).parent)
