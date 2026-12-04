package wtf.hackhub.application.award;

import org.apache.poi.ss.usermodel.CellType;
import org.apache.poi.ss.usermodel.DataFormatter;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.springframework.http.HttpStatus;
import org.springframework.web.multipart.MultipartFile;

import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Set;

final class AwardVotingWorkbook {
	record Voter(String email, String nt, String name, String department, int weight) {}
	private record Identity(String email, String nt) {}
	private static final Set<String> COLUMNS = Set.of("Voting Role", "Pers.No.", "Formatted Name", "Company Name", "Org Unit", "Email", "NT");

	static List<Voter> read(MultipartFile file) {
		return AwardRosterWorkbook.read(file, AwardVotingWorkbook::voters);
	}

	private static List<Voter> voters(Sheet sheet) {
		var header = sheet.getRow(0);
		var columns = new HashMap<String, Integer>();
		if (header != null) for (var cell : header) {
			if (cell.getCellType() != CellType.STRING) continue;
			var label = cell.getStringCellValue().strip();
			if (COLUMNS.contains(label) && columns.put(label, cell.getColumnIndex()) != null)
				throw invalid("Duplicate voting column: " + label + ".");
		}
		if (!columns.keySet().containsAll(Set.of("Voting Role", "Email", "NT")))
			throw invalid("Expected voting columns: Voting Role, Email, NT.");

		var formatter = new DataFormatter(Locale.ROOT);
		var voters = new LinkedHashMap<Identity, Voter>();
		int entries = 0;
		for (var row : sheet) {
			if (row.getRowNum() == 0) continue;
			// The supplied template includes two role examples and notes, with no person filled in.
			if (columns.entrySet().stream().filter(c -> !"Voting Role".equals(c.getKey()))
					.noneMatch(c -> !formatter.formatCellValue(row.getCell(c.getValue())).isBlank())) continue;
			if (++entries > 10000) throw invalid("The voting workbook supports at most 10000 rows with people.");
			var email = value(row, columns.get("Email")).toLowerCase(Locale.ROOT);
			var nt = value(row, columns.get("NT")).toLowerCase(Locale.ROOT);
			var name = value(row, columns.get("Formatted Name"));
			var department = value(row, columns.get("Org Unit"));
			var roleCell = row.getCell(columns.get("Voting Role"));
			var role = roleCell == null || roleCell.getCellType() == CellType.FORMULA ? "" : formatter.formatCellValue(roleCell);
			var weight = switch (role.strip().toLowerCase(Locale.ROOT)) {
				case "1", "1-hod" -> 2;
				case "2", "2-lun representative" -> 1;
				default -> throw invalid("Voting row " + (row.getRowNum() + 1) + ": use 1-HoD or 2-LUN Representative.");
			};
			if ((email.isEmpty() && nt.isEmpty()) || (!email.isEmpty() && !AwardRosterWorkbook.validEmail(email))
					|| (!nt.isEmpty() && !nt.matches("[a-z0-9._-]{1,64}")) || name.length() > 255 || department.length() > 255)
				throw invalid("Voting row " + (row.getRowNum() + 1) + ": check the email, NT, name and department.");
			var voter = new Voter(email.isEmpty() ? null : email, nt.isEmpty() ? null : nt,
					name.isEmpty() ? (email.isEmpty() ? nt : email) : name, department, weight);
			voters.merge(new Identity(voter.email(), voter.nt()), voter, (a, b) -> a.weight() >= b.weight() ? a : b);
		}
		if (voters.isEmpty()) throw invalid("The voting workbook contains no people. Fill in their Email or NT.");
		return List.copyOf(voters.values());
	}

	private static String value(Row row, Integer column) {
		return column == null ? "" : AwardRosterWorkbook.value(row, column);
	}

	private static AwardRosterImport.InvalidRoster invalid(String message) {
		return new AwardRosterImport.InvalidRoster(HttpStatus.BAD_REQUEST, message);
	}
}
