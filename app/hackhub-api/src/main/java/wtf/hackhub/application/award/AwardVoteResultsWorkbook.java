package wtf.hackhub.application.award;

import org.apache.poi.ss.SpreadsheetVersion;
import org.apache.poi.ss.usermodel.CellStyle;
import org.apache.poi.ss.util.CellRangeAddress;
import org.apache.poi.xssf.streaming.SXSSFSheet;
import org.apache.poi.xssf.streaming.SXSSFWorkbook;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.server.ResponseStatusException;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.List;
import java.util.stream.Collectors;

import static org.springframework.http.HttpStatus.PAYLOAD_TOO_LARGE;

final class AwardVoteResultsWorkbook {
	private static final String[] HEADERS = {"Nomination", "Track", "Voter", "Vote weight"};
	private static final int[] WIDTHS = {48, 34, 36, 16};

	static byte[] export(JdbcTemplate db, AwardDirectory.Event event) throws IOException {
		var tracks = event.definition().tracks().stream()
				.collect(Collectors.toMap(AwardDefinition.Track::id, track -> track.name().en()));
		try (var workbook = new SXSSFWorkbook(100); var output = new ByteArrayOutputStream()) {
			var headingStyle = workbook.createCellStyle();
			var headingFont = workbook.createFont();
			headingFont.setBold(true);
			headingStyle.setFont(headingFont);
			var team = sheet(workbook, "Team", headingStyle);
			var individual = sheet(workbook, "Individual", headingStyle);

			// A left join keeps nominations that have no active ballots in the export.
			db.query("""
					SELECT n.nomination_type,n.title,n.track_id,p.name AS voter_name,b.weight
					FROM award_nominations n
					LEFT JOIN award_votes b ON b.event_id=n.event_id AND b.nomination_id=n.id
					LEFT JOIN profiles p ON p.id=b.voter_id
					WHERE n.event_id=? AND n.status='approved' AND NOT n.deleted
					ORDER BY n.nomination_type,n.track_id,
					  sum(coalesce(b.weight,0)) OVER (PARTITION BY n.id) DESC,n.title,n.id,p.name,b.voter_id
					""", statement -> {
				statement.setObject(1, event.id());
				statement.setFetchSize(500);
			}, ballot -> {
				var sheet = "team".equals(ballot.getString("nomination_type")) ? team : individual;
				int index = sheet.getLastRowNum() + 1;
				if (index > SpreadsheetVersion.EXCEL2007.getLastRowIndex())
					throw new ResponseStatusException(PAYLOAD_TOO_LARGE, "Too many voting records for one Excel sheet.");
				var row = sheet.createRow(index);
				String track = ballot.getString("track_id");
				row.createCell(0).setCellValue(ballot.getString("title"));
				row.createCell(1).setCellValue(tracks.getOrDefault(track, track));
				row.createCell(2).setCellValue(ballot.getString("voter_name"));
				row.createCell(3).setCellValue(ballot.getInt("weight"));
			});
			for (var sheet : List.of(team, individual)) {
				sheet.setAutoFilter(new CellRangeAddress(0, sheet.getLastRowNum(), 0, HEADERS.length - 1));
			}
			workbook.write(output);
			return output.toByteArray();
		}
	}

	private static SXSSFSheet sheet(SXSSFWorkbook workbook, String name, CellStyle headingStyle) {
		var sheet = workbook.createSheet(name);
		var headings = sheet.createRow(0);
		for (int column = 0; column < HEADERS.length; column++) {
			var cell = headings.createCell(column);
			cell.setCellValue(HEADERS[column]);
			cell.setCellStyle(headingStyle);
			sheet.setColumnWidth(column, WIDTHS[column] * 256);
		}
		sheet.createFreezePane(0, 1);
		return sheet;
	}
}
