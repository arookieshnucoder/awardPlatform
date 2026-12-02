package wtf.hackhub.application.award;

import org.apache.poi.ss.usermodel.CellStyle;
import org.apache.poi.ss.usermodel.FillPatternType;
import org.apache.poi.ss.usermodel.IndexedColors;
import org.apache.poi.ss.util.CellRangeAddress;
import org.apache.poi.xssf.streaming.SXSSFWorkbook;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.UUID;
import java.util.stream.Collectors;

@Service
public class AwardApprovalWorkbook {
	public static final String MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
	private static final String[] HEADERS = {"No.", "Pers.No.", "Formatted Name", "Org Unit", "Nomination", "Team Name",
			"Category", "Approval Status", "Nominating HoD"};
	private static final int[] WIDTHS = {8, 16, 34, 22, 15, 42, 30, 19, 34};
	private final AwardWorkflowAccess access;
	private final JdbcTemplate db;

	public AwardApprovalWorkbook(AwardWorkflowAccess access, JdbcTemplate db) {
		this.access = access;
		this.db = db;
	}

	/** Export the active submissions for one event at the moment the organiser requests the file. */
	@Transactional(readOnly = true)
	public byte[] export(UUID user, String slug) throws IOException {
		var event = access.managed(user, slug);
		var tracks = event.definition().tracks().stream()
				.collect(Collectors.toMap(AwardDefinition.Track::id, track -> track.name().en()));
		var entries = db.query(AwardWorkflowAccess.VERIFIED + """
				SELECT m.personnel_number,n.submitter_name,n.department,n.nomination_type,n.title,n.track_id,n.status,
				       coalesce(head.roster_name,p.name,'') AS hod_name
				FROM award_nominations n
				LEFT JOIN verified v ON v.profile_id=n.submitter_id
				LEFT JOIN award_event_members m ON m.event_id=n.event_id AND m.roster_email=v.email
				LEFT JOIN award_event_members head ON head.event_id=n.event_id AND head.member_key=n.roster_hod_id
				LEFT JOIN profiles p ON p.id=n.hod_id
				WHERE n.event_id=? AND NOT n.deleted
				ORDER BY n.created_at DESC,n.id
				""", (rs, index) -> {
			boolean team = "team".equals(rs.getString("nomination_type"));
			String track = rs.getString("track_id");
			String status = rs.getString("status");
			return new Entry(status, new String[]{rs.getString("personnel_number"), rs.getString("submitter_name"),
					rs.getString("department"), team ? "Team" : "Individual", team ? rs.getString("title") : "",
					tracks.getOrDefault(track, track), statusLabel(status), rs.getString("hod_name")});
		}, event.id());
		try (var workbook = new SXSSFWorkbook(100); var output = new ByteArrayOutputStream()) {
			var sheet = workbook.createSheet("HoD Approvals");
			var heading = sheet.createRow(0);
			var headerStyle = workbook.createCellStyle();
			var headerFont = workbook.createFont();
			headerFont.setBold(true);
			headerStyle.setFont(headerFont);
			headerStyle.setFillForegroundColor(IndexedColors.PALE_BLUE.getIndex());
			headerStyle.setFillPattern(FillPatternType.SOLID_FOREGROUND);
			for (int column = 0; column < HEADERS.length; column++) {
				var cell = heading.createCell(column);
				cell.setCellValue(HEADERS[column]);
				cell.setCellStyle(headerStyle);
				sheet.setColumnWidth(column, WIDTHS[column] * 256);
			}
			var approved = fill(workbook, IndexedColors.LIGHT_GREEN);
			var pending = fill(workbook, IndexedColors.ROSE);
			var returned = fill(workbook, IndexedColors.LIGHT_ORANGE);
			for (int index = 0; index < entries.size(); index++) {
				var entry = entries.get(index);
				var row = sheet.createRow(index + 1);
				row.createCell(0).setCellValue(entries.size() - index);
				for (int column = 0; column < entry.values().length; column++) {
					row.createCell(column + 1).setCellValue(entry.values()[column]);
				}
				row.getCell(7).setCellStyle(switch (entry.status()) {
					case "approved" -> approved;
					case "rejected" -> returned;
					default -> pending;
				});
			}
			sheet.createFreezePane(0, 1);
			sheet.setAutoFilter(new CellRangeAddress(0, entries.size(), 0, HEADERS.length - 1));
			workbook.write(output);
			return output.toByteArray();
		}
	}

	private static CellStyle fill(SXSSFWorkbook workbook, IndexedColors color) {
		var style = workbook.createCellStyle();
		style.setFillForegroundColor(color.getIndex());
		style.setFillPattern(FillPatternType.SOLID_FOREGROUND);
		return style;
	}

	private static String statusLabel(String status) {
		return switch (status) {
			case "approved" -> "Approved";
			case "rejected" -> "Returned";
			default -> "In approval";
		};
	}

	private record Entry(String status, String[] values) {}
}
